#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]
//! The reader's RSVP actions, their signatures and relay outcomes for the
//! calendar RSVP tests.
use super::engine_review_support::{RELAY, frames};
use super::support::{address, event, key, pk};
use lava89_core::engine::Engine;
use lava89_core::engine::calendar_events::rsvp;
use lava89_core::engine::protocol::{Action, Input, Output};
use lava89_nips::event::UnsignedEvent;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};

pub const ME: u8 = 9;

pub fn calendar(e: &mut Engine, d: &str) -> String {
    e.store.insert(
        event(
            1,
            31923,
            &[&["d", d], &["title", "Talk"], &["start", "1781000000"]],
            "",
            10,
        ),
        None,
    );
    address(31923, 1, d)
}
pub fn answer(author: u8, d: &str, to: &str, status: &str, at: u64) -> NostrEvent {
    event(
        author,
        31925,
        &[&["d", d], &["a", to], &["status", status]],
        "",
        at,
    )
}
pub fn ask(e: &mut Engine, req: &str, to: &str, status: &str, now: u64) {
    e.input(
        Input::Action {
            req: req.into(),
            account: pk(ME),
            action: Action::Publish {
                kind: "calendar-rsvp".into(),
                content: String::new(),
                target: None,
                tags: vec![
                    vec!["a".into(), to.into()],
                    vec!["status".into(), status.into()],
                ],
            },
        },
        now,
    );
}
pub fn unsigned(outputs: &[Output]) -> Option<UnsignedNostrEvent> {
    outputs.iter().find_map(|o| match o {
        Output::Sign { event, .. } => Some(event.clone()),
        _ => None,
    })
}
pub fn error(outputs: &[Output]) -> Option<String> {
    outputs.iter().find_map(|o| match o {
        Output::Error { code, .. } => Some(code.clone()),
        _ => None,
    })
}
pub fn sign(u: &UnsignedNostrEvent) -> NostrEvent {
    let kind = u16::try_from(u.kind).unwrap();
    let signed = UnsignedEvent::new(
        u.pubkey.clone(),
        u.created_at,
        kind,
        u.tags.clone(),
        u.content.clone(),
    )
    .sign(&key(ME), &[ME; 32])
    .unwrap();
    serde_json::from_value(serde_json::to_value(&signed).unwrap()).unwrap()
}
pub fn mine(e: &Engine, to: &str) -> Option<(String, &'static str)> {
    rsvp::mine(&e.store, &pk(ME), to).map(|(ev, s)| (ev.id.clone(), s.name()))
}
/// A relay that is online and takes writes.
pub fn relay(e: &mut Engine) {
    e.input(
        Input::Configure {
            relays: vec![RELAY.into()],
        },
        5_000,
    );
    e.tick(5_001);
    e.network.connected(RELAY, 5_002);
    e.tick(5_003);
    let _ = frames(e);
    let _ = e.drain();
}
/// Sign the asked answer and send it; the outputs of acceptance and the event.
pub fn signed(e: &mut Engine, req: &str, now: u64) -> (Vec<Output>, NostrEvent) {
    let u = unsigned(&e.drain()).expect("reaches the signer");
    let ev = sign(&u);
    e.accept_signature(req.into(), Some(ev.clone()), None, now, || {});
    let out = e.drain();
    e.network.connected(RELAY, now + 1);
    e.tick(now + 2);
    (out, ev)
}
/// Settle the publication; the action's result outputs.
pub fn settle(e: &mut Engine, from: u64, steps: u64, every: u64) -> Vec<Output> {
    let mut out = vec![];
    for step in 1..=steps {
        e.tick(from + step * every);
        out.extend(e.drain());
    }
    out
}
pub fn result(outputs: &[Output]) -> Option<(Option<String>, Vec<String>)> {
    outputs.iter().find_map(|o| match o {
        Output::Result {
            error, deliveries, ..
        } => Some((
            error.clone(),
            deliveries.iter().map(|d| d.state.clone()).collect(),
        )),
        _ => None,
    })
}
