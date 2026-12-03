//! Group reactions by label, image identity and author; paginate unique members.
use super::hidden;
use crate::engine::{Engine, activity_data, rows, wire};
use serde_json::{Value, json};
use std::collections::BTreeMap;
struct Reactor {
    event: crate::store::Event,
    count: usize,
}
pub(super) fn reactors(
    engine: &Engine,
    id: &str,
    account: Option<&str>,
    offset: usize,
    limit: usize,
) -> (Vec<Value>, Option<usize>) {
    let mut events = engine.store.reactions(id);
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    let mut members: BTreeMap<(String, Option<String>, String), Reactor> = BTreeMap::new();
    for event in events.into_iter().take(activity_data::MAX_EVENTS) {
        if hidden(engine, account, &event) {
            continue;
        }
        let key = (
            crate::reactions::label(&event.content).to_owned(),
            crate::reactions::image_url(&event),
            event.pubkey.clone(),
        );
        members
            .entry(key)
            .and_modify(|r| r.count += 1)
            .or_insert(Reactor { event, count: 1 });
    }
    let mut members: Vec<_> = members.into_iter().collect();
    members.sort_by(|(_, a), (_, b)| {
        (b.event.created_at, &b.event.id).cmp(&(a.event.created_at, &a.event.id))
    });
    let next = (offset.saturating_add(limit) < members.len()).then_some(offset + limit);
    let mut result: Vec<Value> = vec![];
    for ((label, url, _), r) in members.into_iter().skip(offset).take(limit) {
        let event = &r.event;
        let actor = json!({"author":wire::note::author(&rows::author_for(&engine.store,&event.pubkey,account)), "content":event.content,"at":event.created_at.saturating_mul(1000),"count":r.count,"act":wire::acts::act_ref(&engine.store,event,account)});
        let key = json!([label, url]).to_string();
        if let Some(group) = result.iter_mut().find(|group| group["key"] == key) {
            if let Some(actors) = group["actors"].as_array_mut() {
                actors.push(actor);
            }
        } else {
            result.push(json!({"kind":"reactors","key":key,"emoji":wire::emoji::reaction(&engine.store,event),"actors":[actor]}));
        }
    }
    (result, next)
}
