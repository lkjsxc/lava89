//! Project follow packs into finished rows; the interface never parses a pack.
use super::{Query, note};
use crate::engine::{Engine, follow_packs, rows};
use lava89_protocol::{AddressPointer, encode_naddr};
use serde_json::{Value, json};
use std::collections::HashSet;

/// Faces shown on a pack card, in member order.
const SAMPLE: usize = 6;
/// Relay hints carried in a pack's naddr.
const HINTS: usize = 3;

pub(super) fn rows(e: &Engine, q: &Query, weight: impl Fn(&str) -> u64) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    let follows: HashSet<String> = account
        .and_then(|a| e.store.reader_follows(a))
        .map(|keys| keys.iter().cloned().collect())
        .unwrap_or_default();
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    follow_packs::events(&e.store, &converted, &e.private_lists)
        .unwrap_or_default()
        .into_iter()
        .filter_map(follow_packs::parse)
        .map(|pack| {
            let relays: Vec<String> = e
                .store
                .seen_on(&pack.event.id)
                .iter()
                .take(HINTS)
                .cloned()
                .collect();
            let naddr = encode_naddr(&AddressPointer {
                identifier: pack.identifier.clone(),
                pubkey: pack.event.pubkey.clone(),
                kind: follow_packs::KIND,
                relays: (!relays.is_empty()).then_some(relays),
            })
            .ok();
            let followed = pack.members.iter().filter(|m| follows.contains(*m)).count();
            let own = account.is_some_and(|a| a == pack.event.pubkey);
            let mut row = json!({
                "kind": "followPack",
                "key": pack.event.id,
                "address": pack.address,
                "naddr": naddr,
                "author": author(&pack.event.pubkey),
                "title": pack.title,
                "at": pack.event.created_at.saturating_mul(1000),
                "members": pack.members.len(),
                "followed": followed,
                "sample": pack.members.iter().take(SAMPLE).map(|m| author(m)).collect::<Vec<_>>(),
                "limited": pack.limited,
            });
            if converted.target.is_some() {
                // A member hydration window may be partial. Bind the entire
                // selection to this exact revision and account in one row.
                row["membership"] = json!({
                    "account": account,
                    "people": people(e, &converted, &pack.members, &weight),
                });
            }
            if let Some(text) = pack.description {
                row["description"] = json!(text);
            }
            if let Some(url) = pack.image {
                row["image"] = json!(url);
            }
            if own {
                row["mine"] = json!(true);
            }
            row
        })
        .collect()
}

pub(super) fn people(
    e: &Engine,
    q: &crate::engine::protocol::Query,
    keys: &[String],
    weight: impl Fn(&str) -> u64,
) -> Vec<Value> {
    let muted =
        follow_packs::scope(q).map(|_| follow_packs::muted_people(&e.store, q, &e.private_lists));
    // Project pending batches once for the window, not once per member.
    let account = q.account.as_deref();
    let follows = account
        .and_then(|a| e.store.reader_follows(a))
        .unwrap_or_default();
    let follows: HashSet<_> = follows.iter().collect();
    keys.iter()
        .map(|key| {
            let mut row = super::people::person_with_follow(
                e,
                key,
                account,
                weight(key),
                follows.contains(key),
            );
            if muted.as_ref().is_some_and(|set| set.contains(key)) {
                row["author"]["muted"] = json!(true);
            }
            row
        })
        .collect()
}
