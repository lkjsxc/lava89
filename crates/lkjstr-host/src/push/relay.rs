use super::{
    config, now,
    policy::{KINDS, MESSAGE},
};
use futures_util::{SinkExt, StreamExt};
use lkjstr_protocol::{
    ClientMessage, EventFramePolicy, NostrEvent, NostrFilter, RelayMessage, VerificationResult,
    encode_client_message, parse_relay_message, verify_event,
};
use std::{collections::BTreeMap, time::Duration};
use tokio::{
    net::TcpStream,
    sync::{mpsc, watch},
    time,
};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, client_async_tls_with_config,
    tungstenite::{Message, protocol::WebSocketConfig},
};

pub(super) const MAX_CONNECTIONS: usize = 64;
pub(super) const MAX_RELAYS: usize = 8;
const MAX_FRAME: usize = 64 * 1024;
const POLICY: EventFramePolicy = EventFramePolicy {
    max_event_content_bytes: 48 * 1024,
    max_event_tags: 256,
    max_tag_fields: 32,
    max_tag_field_bytes: 4096,
};

#[derive(Clone, Default, Eq, PartialEq)]
pub(super) struct Plan {
    pub listening: Vec<String>,
    pub gifts: Vec<String>,
    pub discovery: Vec<String>,
    pub profiles: Vec<String>,
}

pub(super) enum Lane {
    Live,
    Account,
    Profile,
}

pub(super) struct Delivery {
    pub relay: String,
    pub lane: Lane,
    pub event: NostrEvent,
}

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub(super) async fn run(
    url: String,
    fixture: bool,
    mut plan: watch::Receiver<Plan>,
    frames: mpsc::Sender<Delivery>,
) {
    let mut backoff: u64 = 1;
    loop {
        if plan.has_changed().is_err() || frames.is_closed() {
            return;
        }
        if let Ok(Ok(socket)) = time::timeout(Duration::from_secs(8), connect(&url, fixture)).await
        {
            let since = time::Instant::now();
            let _ = session(socket, &url, &mut plan, &frames).await;
            if since.elapsed() > Duration::from_secs(60) {
                backoff = 1;
            }
        }
        tokio::select! {
            () = time::sleep(Duration::from_secs(backoff)) => {}
            () = frames.closed() => return,
        }
        backoff = (backoff * 2).min(60);
    }
}

async fn connect(raw: &str, fixture: bool) -> Result<Socket, ()> {
    let url = config::relay_url(raw, fixture).ok_or(())?;
    let stream = if fixture {
        TcpStream::connect((
            url.host_str().ok_or(())?.trim_matches(['[', ']']),
            url.port().ok_or(())?,
        ))
        .await
    } else {
        let pinned = crate::outbound::resolve(&url).await?;
        TcpStream::connect(pinned.as_slice()).await
    }
    .map_err(|_| ())?;
    let config = WebSocketConfig::default()
        .read_buffer_size(8 * 1024)
        .write_buffer_size(0)
        .max_frame_size(Some(MAX_FRAME))
        .max_message_size(Some(MAX_FRAME))
        .max_write_buffer_size(MAX_FRAME * 2);
    client_async_tls_with_config(url.as_str(), stream, Some(config), None)
        .await
        .map(|(socket, _)| socket)
        .map_err(|_| ())
}

async fn session(
    mut socket: Socket,
    url: &str,
    plan: &mut watch::Receiver<Plan>,
    frames: &mpsc::Sender<Delivery>,
) -> Result<(), ()> {
    let mut old = Plan::default();
    let mut ids = [String::new(), String::new(), String::new()];
    let mut sequence = 0u64;
    let mut live = false;
    let mut ping = time::interval(Duration::from_secs(20));
    let mut received = time::Instant::now();
    loop {
        let next = plan.borrow_and_update().clone();
        if next.discovery != old.discovery {
            replace(
                &mut socket,
                &mut ids[1],
                &mut sequence,
                discovery(next.discovery.clone(), vec![10002, 10000, 10050]),
            )
            .await?;
        }
        if next.listening != old.listening || next.gifts != old.gifts {
            replace(&mut socket, &mut ids[0], &mut sequence, live_filters(&next)).await?;
            live = false;
        }
        if next.profiles != old.profiles {
            replace(
                &mut socket,
                &mut ids[2],
                &mut sequence,
                discovery(next.profiles.clone(), vec![0]),
            )
            .await?;
        }
        old = next;
        tokio::select! {
            update = plan.changed() => update.map_err(|_| ())?,
            _ = ping.tick() => {
                if received.elapsed() > Duration::from_secs(65) { return Err(()); }
                send(&mut socket, Message::Ping(Vec::new().into())).await?;
            }
            frame = socket.next() => {
                let frame = frame.ok_or(())?.map_err(|_| ())?;
                received = time::Instant::now();
                if frame.is_close() { return Err(()); }
                let Message::Text(raw) = frame else { continue };
                match parse_relay_message(raw.as_str(), Some(&POLICY)) {
                    Ok(RelayMessage::Eose(id)) if id == ids[0] => live = true,
                    Ok(RelayMessage::Closed { subscription_id, .. }) if subscription_id == ids[0] => return Err(()),
                    Ok(RelayMessage::Event { subscription_id, event }) => {
                        let lane = if subscription_id.is_empty() { continue }
                        else if subscription_id == ids[0] && live && KINDS.contains(&event.kind) {
                            Lane::Live
                        } else if subscription_id == ids[1] && matches!(event.kind, 10000 | 10002 | 10050)
                            && old.discovery.binary_search(&event.pubkey).is_ok() {
                            Lane::Account
                        } else if subscription_id == ids[2] && event.kind == 0
                            && old.profiles.binary_search(&event.pubkey).is_ok() {
                            Lane::Profile
                        } else { continue };
                        if let VerificationResult::Ok(event) = verify_event(&event) {
                            frames.send(Delivery { relay: url.into(), lane, event }).await.map_err(|_| ())?;
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

async fn send(socket: &mut Socket, message: Message) -> Result<(), ()> {
    time::timeout(Duration::from_secs(5), socket.send(message))
        .await
        .map_err(|_| ())?
        .map_err(|_| ())
}

async fn replace(
    socket: &mut Socket,
    slot: &mut String,
    sequence: &mut u64,
    filters: Vec<NostrFilter>,
) -> Result<(), ()> {
    if !slot.is_empty() {
        let frame =
            encode_client_message(&ClientMessage::Close(std::mem::take(slot))).map_err(|_| ())?;
        send(socket, Message::text(frame)).await?;
    }
    if !filters.is_empty() {
        *sequence += 1;
        *slot = format!("push-{sequence}");
        let frame = encode_client_message(&ClientMessage::Req {
            subscription_id: slot.clone(),
            filters,
        })
        .map_err(|_| ())?;
        send(socket, Message::text(frame)).await?;
    }
    Ok(())
}

fn live_filters(plan: &Plan) -> Vec<NostrFilter> {
    let mut filters = Vec::new();
    if !plan.listening.is_empty() {
        filters.push(NostrFilter {
            kinds: Some(KINDS.into_iter().filter(|&kind| kind != MESSAGE).collect()),
            limit: Some(0),
            since: Some(now()),
            tags: BTreeMap::from([("p".into(), plan.listening.clone())]),
            ..Default::default()
        });
    }
    if !plan.gifts.is_empty() {
        // NIP-59 randomizes created_at. This lane opens only after EOSE.
        filters.push(NostrFilter {
            kinds: Some(vec![MESSAGE]),
            limit: Some(0),
            tags: BTreeMap::from([("p".into(), plan.gifts.clone())]),
            ..Default::default()
        });
    }
    filters
}

fn discovery(authors: Vec<String>, kinds: Vec<u64>) -> Vec<NostrFilter> {
    if authors.is_empty() {
        return vec![];
    }
    vec![NostrFilter {
        limit: Some((authors.len() * kinds.len()) as u64),
        authors: Some(authors),
        kinds: Some(kinds),
        ..Default::default()
    }]
}
