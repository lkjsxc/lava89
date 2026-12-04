//! Settings consumes public list membership; a missing set still has a removable row.
use crate::engine::{Engine, emoji, rows};
use serde_json::{Value, json};

pub(super) fn rows(engine: &Engine, account: Option<&str>) -> Vec<Value> {
    let (direct, sets) = emoji::management(&engine.store, account);
    let mut result: Vec<_> = direct.into_iter().map(super::emoji::entry).collect();
    result.extend(sets.into_iter().map(|set| json!({
        "kind":"emojiSet", "key":format!("emoji-set:{}",set.address), "address":set.address,
        "title":set.title, "author":super::note::author(&rows::author(&engine.store,&set.author)),
        "available":set.available, "count":set.count,
        "preview":set.preview.into_iter().map(|entry| json!({"code":entry.code,"url":entry.url})).collect::<Vec<_>>()
    })));
    result
}

pub(super) fn catalog(engine: &Engine, query: &crate::engine::protocol::Query) -> Vec<Value> {
    use lava89_protocol::{AddressPointer, encode_naddr};
    let membership_known = query.account.as_deref().is_none_or(|a| {
        engine.store.replaceable(a, 10030).is_some()
            || engine.network.list_loaded(&engine.store, a, 10030)
    });
    emoji::catalog(&engine.store, query).into_iter().filter_map(|set| {
        let note = super::activity_rows::full_note(engine, &set.event.id, query.account.as_deref())?;
        let relays = super::deep_links::seen_relays(&set.event.id, &engine.store);
        let naddr = encode_naddr(&AddressPointer { pubkey: set.event.pubkey.clone(), identifier: set.identifier.clone(), kind: 30030, relays: Some(relays.clone()) }).ok();
        let emojis: Vec<_> = set.emojis.into_iter().map(|e| json!({"code":e.code,"url":e.url})).collect();
        Some(json!({"kind":"emojiSet", "key":format!("emoji-set:{}",set.address), "address":set.address,
            "identifier":set.identifier,"naddr":naddr,"title":set.title,
            "image":crate::engine::emoji_home::metadata(&set.event,"image",2048),
            "description":crate::engine::emoji_home::metadata(&set.event,"description",4096),
            "author":super::note::author(&rows::author(&engine.store,&set.event.pubkey)),
            "createdAt":set.event.created_at.saturating_mul(1000),"saved":set.saved,"membershipKnown":membership_known,
            "available":true,"count":emojis.len(),"preview":emojis.iter().take(12).collect::<Vec<_>>(),"emojis":emojis,
            "limited":set.limited,"relays":relays,"note":note}))
    }).collect()
}
