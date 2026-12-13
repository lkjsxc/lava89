//! Project NIP-53 activities and chat into finished rows; the interface never parses them.
use super::{Query, note};
use crate::engine::{Engine, live, rows};
use lava89_protocol::{AddressPointer, encode_naddr};
use serde_json::{Value, json};

/// Faces drawn beside the host.
const PEOPLE: usize = 6;

fn ms(seconds: u64) -> u64 {
    seconds.saturating_mul(1000)
}

pub(super) fn row(e: &Engine, l: &live::Listed, account: Option<&str>) -> Value {
    let a = &l.activity;
    let ev = &l.event;
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    let host = a.host().map_or(ev.pubkey.as_str(), |p| p.pubkey.as_str());
    let address = format!("30311:{}:{}", ev.pubkey, a.identifier);
    let mut relays: Vec<String> = e.store.seen_on(&ev.id).into_iter().take(2).collect();
    relays.extend(a.relays.iter().take(2).cloned());
    relays.dedup();
    let naddr = encode_naddr(&AddressPointer {
        kind: 30311,
        pubkey: ev.pubkey.clone(),
        identifier: a.identifier.clone(),
        relays: Some(relays),
    })
    .unwrap_or_default();
    let people: Vec<Value> = a
        .participants
        .iter()
        .filter(|p| p.pubkey != host)
        .take(PEOPLE)
        .map(|p| author(&p.pubkey))
        .collect();
    let mut v = json!({
        "kind": "live",
        "key": format!("live:{address}"),
        "address": address,
        "naddr": naddr,
        "title": a.title,
        "status": a.status().as_str(),
        "state": l.state.as_str(),
        "updatedAt": ms(l.updated),
        "host": author(host),
        "people": people,
        "topics": a.topics,
        "own": account.is_some_and(|me| me == ev.pubkey || me == host),
    });
    let mut put = |key: &str, value: Value| v[key] = value;
    if !a.summary.is_empty() {
        put("summary", json!(a.summary));
    }
    if let Some(url) = &a.image {
        put("image", json!(url));
    }
    if let Some(url) = a.streaming.first() {
        put("streaming", json!(url));
    }
    if let Some(url) = &a.recording {
        put("recording", json!(url));
    }
    if let Some(at) = a.starts {
        put("starts", json!(ms(at)));
    }
    if let Some(at) = a.ends {
        put("ends", json!(ms(at)));
    }
    if let Some(n) = a.current {
        put("viewers", json!(n));
    }
    if let Some(at) = l.chat_at {
        put("chatAt", json!(ms(at)));
    }
    v
}

/// `live`: every listed activity in directory order. `stream`: the activity's
/// head row (pinned through windows, sources.rs) and then its chat.
pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    if q.source == "live" {
        return directory(e, q);
    }
    head(e, q).into_iter().chain(chat(e, q)).collect()
}

fn directory(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    live::directory(&e.store, &converted, &e.private_lists)
        .iter()
        .map(|l| row(e, l, account))
        .collect()
}

/// The head row of a `stream` query, when the activity is known and not muted.
fn head(e: &Engine, q: &Query) -> Option<Value> {
    let converted = q.convert()?;
    let listed = live::focus(&e.store, &converted, &e.private_lists)?;
    Some(row(e, &listed, q.account.as_deref()))
}

/// The `stream` source's chat: one compact row per kind 1311 message, newest first.
fn chat(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    live::messages(&e.store, &converted, &e.private_lists)
        .iter()
        .map(|event| {
            let parsed = rows::row_with_lists(&e.store, event, account, 0, &e.private_lists);
            let (segments, _, _) = note::parts(&parsed, &e.store, true);
            json!({
                "kind": "live-chat",
                "key": event.id,
                "id": event.id,
                "at": ms(event.created_at),
                "author": note::author(&rows::author_for(&e.store, &event.pubkey, account)),
                "segments": segments,
                "own": account == Some(event.pubkey.as_str()),
            })
        })
        .collect()
}
