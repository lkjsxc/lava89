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
