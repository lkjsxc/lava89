#![allow(dead_code, clippy::expect_used)]
//! Drives a follow or mute edit's freshness read (Duet 52): the engine builds a kind 3 or 10000 edit only after
//! every relay its `~list-action` read went to has answered, so tests open those relays and answer the read here.
use lava89_core::engine::{Engine, network::Effect, protocol};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

/// Configures `url` as the one read and write relay, for tests whose engine otherwise knows no relay to read from.
pub fn configure(e: &mut Engine, url: &str, now: u64) {
    e.input(
        protocol::Input::Configure {
            relays: vec![url.into()],
        },
        now,
    );
}
/// Configures `relay` alone, opens the `account` view and returns the owner lookup sent to the connected relay.
pub fn owner_lookup(e: &mut Engine, relay: &str, account: &str) -> Value {
    configure(e, relay, 0);
    let query = protocol::Query {
        account: Some(account.into()),
        ..Default::default()
    };
    let sub = "feed".into();
    e.input(protocol::Input::Open { sub, query }, 0);
    e.network.connected(relay, 1);
    e.network.tick(101);
    e.network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(_, text) => serde_json::from_str::<Value>(&text).ok(),
            _ => None,
        })
        .find(|f| f[0] == "REQ" && f[2]["authors"] == json!([account]))
        .expect("owner lookup")
}
/// Whether a relay frame reads one author's follow, mute or bookmark list: the edit's own read, or an owner lookup the
/// engine re-sent, which an absent list's evidence also waits for.
pub fn is_list_read(frame: &Value) -> bool {
    let kinds = frame[2]["kinds"].as_array();
    frame[0] == "REQ"
        && kinds.is_some_and(|ks| [3, 10000, 10003].iter().any(|k| ks.contains(&json!(k))))
        && frame[2]["authors"].as_array().is_some_and(|a| a.len() == 1)
}
/// Engine time one round of reads runs for: a relay paces its next REQ by up to 100 ms.
pub const SETTLE_MS: u64 = 300;
/// Rounds `each_read` always runs, so its clock ends at a fixed `now + SETTLED_MS`.
const ROUNDS: u64 = 6;
/// How far past `now` `settle` and `each_read` move the engine clock; a test acting again starts after it.
pub const SETTLED_MS: u64 = ROUNDS * SETTLE_MS;
/// The list reads sent from `now` to `now + SETTLE_MS`, with their relay, after opening every relay the engine
/// asked to open (the test stands in for the socket: an open succeeds at once).
pub fn list_reads(e: &mut Engine, now: u64) -> Vec<(String, Value)> {
    let mut reads = vec![];
    for at in (now..=now + SETTLE_MS).step_by(50) {
        e.tick(at);
        for effect in e.network.drain_effects() {
            match effect {
                Effect::Connect(relay) => e.network.connected(&relay, at),
                Effect::Send(relay, text) => {
                    let frame: Value = serde_json::from_str(&text).expect("relay frame");
                    if is_list_read(&frame) {
                        reads.push((relay, frame));
                    }
                }
                _ => {}
            }
        }
    }
    reads
}
/// Answers one list read: each of `lists` this read asks for, then EOSE.
pub fn answer(e: &mut Engine, relay: &str, req: &Value, lists: &[&NostrEvent], now: u64) {
    for list in lists.iter().filter(|l| {
        req[2]["authors"] == json!([l.pubkey])
            && req[2]["kinds"]
                .as_array()
                .is_some_and(|ks| ks.contains(&json!(l.kind)))
    }) {
        let received = e
            .network
            .message(relay, &json!(["EVENT", req[1], list]).to_string(), now)
            .expect("requested relay event");
        e.enqueue(relay.into(), received);
    }
    e.network
        .message(relay, &json!(["EOSE", req[1]]).to_string(), now);
}
/// Drives the list reads from `now`: once no further read goes out in a round, hands each read sent so far to
/// `on_read` (with the time to answer it at), so a relay answers like one a little slower than the engine's REQ
/// pacing. Runs a fixed number of rounds, since a later read may only go out once earlier ones finished.
/// Returns `now + SETTLED_MS`.
pub fn each_read(
    e: &mut Engine,
    now: u64,
    mut on_read: impl FnMut(&mut Engine, &str, &Value, u64),
) -> u64 {
    let (mut at, mut sent): (u64, Vec<(String, Value)>) = (now, vec![]);
    for _ in 0..ROUNDS {
        let reads = list_reads(e, at);
        at += SETTLE_MS;
        if reads.is_empty() {
            for (relay, req) in sent.drain(..) {
                on_read(e, &relay, &req, at);
            }
        }
        sent.extend(reads);
    }
    for (relay, req) in sent.drain(..) {
        on_read(e, &relay, &req, at);
    }
    at
}
/// Opens the relays, answers every list read sent (with the matching `lists` the relay holds, then EOSE), ticks,
/// and returns everything the engine emitted since the last drain, signer requests included.
pub fn settle(e: &mut Engine, lists: &[&NostrEvent], now: u64) -> Vec<protocol::Output> {
    let at = each_read(e, now, |e, relay, req, at| answer(e, relay, req, lists, at));
    e.tick(at);
    e.drain()
}
/// The first signer request in `out`.
pub fn sign_request(out: &[protocol::Output]) -> Option<&lava89_protocol::UnsignedNostrEvent> {
    out.iter().find_map(|o| match o {
        protocol::Output::Sign { event, .. } => Some(event),
        _ => None,
    })
}
/// The outputs answering the action `req`: its signer request or its refusal.
pub fn outputs_for(out: &[protocol::Output], req: &str) -> Vec<protocol::Output> {
    out.iter()
        .filter(|o| match o {
            protocol::Output::Sign { req: r, .. } => r == req,
            protocol::Output::Error { req: Some(r), .. } => r == req,
            _ => false,
        })
        .cloned()
        .collect()
}
/// The first refusal code in `out`.
pub fn refusal(out: &[protocol::Output]) -> Option<&str> {
    out.iter().find_map(|o| match o {
        protocol::Output::Error { code, .. } => Some(code.as_str()),
        _ => None,
    })
}
/// Settles the list reads with the follow and mute lists `account` holds in the Store as each relay's copy.
pub fn settle_held(e: &mut Engine, account: &str, now: u64) -> Vec<protocol::Output> {
    let held: Vec<_> = [3, 10000]
        .into_iter()
        .filter_map(|kind| e.store.replaceable(account, kind))
        .map(|list| list.as_ref().clone())
        .collect();
    settle(e, &held.iter().collect::<Vec<_>>(), now)
}
