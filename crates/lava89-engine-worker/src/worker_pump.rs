//! Drain relay effects outside callbacks, then service bounded Worker jobs.
use super::*;
use crate::browser::socket::SocketEvent;
use lava89_core::engine::network::Effect;
use std::rc::Weak;
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    check::pump(host);
    shared::expire(host);
    bunker::sync(&mut host.borrow_mut());
    // Apply newly verified relay choices and local mute policy before
    // projecting evidence or draining reserved diagnostic requests.
    accounts::status(host);
    follow_care::pump(&mut host.borrow_mut());
    let (effects, outputs, settled_action_windows) = {
        let mut h = host.borrow_mut();
        (
            h.engine.network.drain_effects(),
            h.engine.drain(),
            h.action_windows.is_empty(),
        )
    };
    {
        let mut h = host.borrow_mut();
        emoji_history::pump(&mut h);
        for answer in h.engine.drain_client_info() {
            h.scope.direct(
                answer.client,
                &lava89_core::engine::wire::Session::client_info(answer),
            );
        }
    }
    let start = crate::measure::now();
    for o in outputs {
        {
            let mut h = host.borrow_mut();
            h.sign_trace.output(&o);
            // A stale prepared mute is prepared again; its window stays open for the final answer.
            if mute_edits::output(&mut h, &o) {
                continue;
            }
            action_windows::output(&mut h, &o);
        }
        if direct_messages::output(host, &o) {
            continue;
        }
        if !signing::process(host, &o) {
            post(&host.borrow(), &o);
        }
    }
    host.borrow_mut()
        .sign_trace
        .span(sign_trace::Activity::Output, start);
    for effect in effects {
        match effect {
            Effect::Inspect(url) => relay_info(host, url),
            Effect::Connect(url) => {
                if host.borrow().sockets.contains_key(&url) {
                    continue;
                }
                let weak: Weak<RefCell<Host>> = Rc::downgrade(host);
                let relay = url.clone();
                let socket = Socket::connect(&url, move |event| {
                    if let Some(h) = weak.upgrade() {
                        {
                            let mut h = h.borrow_mut();
                            // Stored events and EOSE can share a background turn. A connection
                            // change or a publication's OK may be what a post is waiting on.
                            match &event {
                                SocketEvent::Open => h.wake_open(),
                                SocketEvent::Message(text) if !text.starts_with("[\"OK\"") => {
                                    h.wake_background()
                                }
                                _ => h.wake(),
                            }
                            match event {
                                SocketEvent::Open => {
                                    let at = h.time();
                                    h.engine.network.relay_opened(&relay, at);
                                }
                                SocketEvent::Closed(reason) => {
                                    let at = h.time();
                                    h.engine.network.disconnected(&relay, at);
                                    if let Some(r) = h.engine.network.relays.get_mut(&relay) {
                                        r.last_error = Some(reason.chars().take(512).collect());
                                    }
                                }
                                SocketEvent::Message(text) => {
                                    h.traffic.record(&relay, &text, false);
                                    let begin = crate::measure::now();
                                    let at = h.time();
                                    let h = &mut *h;
                                    if let Some(e) = h.engine.network.message_observed(
                                        &relay,
                                        &text,
                                        at,
                                        |req| {
                                            h.sign_trace.accepted(req);
                                        },
                                    ) {
                                        h.engine.enqueue(relay.clone(), e);
                                    }
                                    h.sign_trace.span(sign_trace::Activity::Ingest, begin);
                                }
                            }
                        }
                        // Effects are drained by the next tick, outside the callback borrow.
                    }
                });
                match socket {
                    Ok(socket) => {
                        host.borrow_mut().sockets.insert(url, socket);
                    }
                    Err(_) => {
                        let mut h = host.borrow_mut();
                        let at = h.time();
                        h.engine.network.disconnected(&url, at)
                    }
                }
            }
            Effect::Disconnect(url) => {
                host.borrow_mut().sockets.remove(&url);
            }
            Effect::Send(url, text) => {
                let sent = host
                    .borrow()
                    .sockets
                    .get(&url)
                    .is_some_and(|s| s.send(&text));
                let mut h = host.borrow_mut();
                let at = h.time();
                if sent {
                    h.traffic.record(&url, &text, true);
                } else {
                    h.sockets.remove(&url);
                    h.wake();
                }
                h.engine.network.care_send_result(&url, &text, sent);
                h.engine.publication_frame_sent(&url, &text, sent, at);
            }
        }
    }
    if settled_action_windows {
        action_windows::snapshot(&mut host.borrow_mut(), false);
    }
    let cache_start = crate::measure::now();
    storage::pump(host);
    traffic::pump(host);
    follow_lists::pump(host);
    avatars::pump(host);
    public_cache::pump(host);
    note_outbox::persist(host);
    persist(host);
    host.borrow_mut()
        .sign_trace
        .span(sign_trace::Activity::Cache, cache_start);
    identity::identities(host);
    pairing::pump(host);
    napplet::pump(host);
    accounts::pump_accounts(host);
    zaps::pump(host);
    wallets::pump(host);
    relay_auth::pump_auth(host);
    uploads::pump_uploads(host);
    uploads::checks::pump(host);
    previews::pump_previews(host);
    direct_messages::pump(host);
    private_lists::pump(host);
    mute_edits::pump(host);
    record_sync::pump(host);
    native_wallet::pump(host);
    trending::validate(&mut host.borrow_mut());
}
