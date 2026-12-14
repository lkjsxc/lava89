//! The retained activity projection uses the ordinary feed's key, time and month/ordinal anchors.
//! Only the requested window is serialized; the rail counts all retained groups.
use super::{following::Group, full_note};
use crate::engine::rows;
use crate::engine::{
    Engine,
    activity_data::Window,
    wire::{queries::Anchor, timeline::month_start, timeline_days::Days},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const MAX_WINDOW: usize = 800;

pub(super) fn range(groups: &[(String, Group)], request: &Window) -> (usize, usize, usize) {
    let index = match &request.anchor {
        Anchor::Top(_) => 0,
        Anchor::Key { key } => groups.iter().position(|(id, _)| id == key).unwrap_or(0),
        Anchor::Time { at } => groups
            .iter()
            .position(|(_, g)| g.event.created_at.saturating_mul(1000) <= *at)
            .unwrap_or(groups.len().saturating_sub(1)),
        Anchor::Month { month, offset, .. } => {
            let first = groups
                .iter()
                .position(|(_, g)| month_start(g.event.created_at) <= *month);
            first
                .map(|i| {
                    groups
                        .iter()
                        .enumerate()
                        .skip(i)
                        .take_while(|(_, (_, g))| month_start(g.event.created_at) == *month)
                        .nth(*offset)
                        .map(|(i, _)| i)
                        .or_else(|| {
                            groups
                                .iter()
                                .enumerate()
                                .skip(i)
                                .take_while(|(_, (_, g))| month_start(g.event.created_at) == *month)
                                .last()
                                .map(|(i, _)| i)
                        })
                        .unwrap_or(i)
                })
                .unwrap_or(groups.len().saturating_sub(1))
        }
    };
    let before = request.before.min(MAX_WINDOW - 1);
    let after = request.after.clamp(1, MAX_WINDOW - before);
    let start = index.saturating_sub(before);
    let through = if matches!(request.anchor, Anchor::Top(_)) {
        request
            .head_through
            .as_ref()
            .and_then(|key| groups.iter().position(|(id, _)| id == key))
            .map_or(0, |i| i + 1)
    } else {
        0
    };
    let end = index
        .saturating_add(after)
        .max(through)
        .min(start + MAX_WINDOW)
        .min(groups.len());
    (index, start, end)
}

pub(super) fn project(
    engine: &Engine,
    account: &str,
    groups: &[(String, Group)],
    request: &Window,
    now: u64,
) -> (Vec<Value>, Value) {
    let (index, start, end) = range(groups, request);
    let mut counts = BTreeMap::<u64, usize>::new();
    let mut positions = Vec::new();
    let return_key = match &request.anchor {
        Anchor::Month { return_key, .. } => return_key.as_deref(),
        _ => None,
    };
    let mut days = Days::new(engine.calendar.zone(), engine.calendar.day_start(now));
    for (i, (id, g)) in groups.iter().enumerate() {
        let at = g.event.created_at.saturating_mul(1000).min(now);
        let month = month_start(at / 1000);
        let offset = counts.entry(month).or_default();
        days.count(engine.calendar.as_ref(), at, month, *offset);
        if (start..end).contains(&i) || return_key == Some(id) {
            positions.push(json!({"key":id,"at":at,"month":month,"offset":*offset}));
        }
        *offset += 1;
    }
    let mut timeline = json!({"supported":true,"older":false,
        "newest":groups.first().map_or(0,|(_,g)|g.event.created_at.saturating_mul(1000)),
        "oldest":groups.last().map_or(0,|(_,g)|g.event.created_at.saturating_mul(1000)),
        "months":counts.into_iter().rev().map(|(at,count)|json!({"at":at,"count":count})).collect::<Vec<_>>(),
        "positions":positions});
    let anchor = match &request.anchor {
        Anchor::Top(_) => None,
        Anchor::Key { key } => Some(key),
        Anchor::Time { .. } | Anchor::Month { .. } => groups.get(index).map(|(id, _)| id),
    };
    if let Some(key) = anchor {
        timeline["anchor"] = json!(key);
    }
    days.fields(&mut timeline);
    let rows = groups[start..end]
        .iter()
        .map(|(id, g)| row(engine, account, id, g))
        .collect();
    (
        rows,
        json!({"atTop":start==0,"cachedEnd":end==groups.len(),"above":start,"timeline":timeline}),
    )
}

pub(super) fn row(engine: &Engine, account: &str, id: &str, group: &Group) -> Value {
    let mut row = json!({"kind":"following","key":id,"id":id,"actor":super::super::note::author(&rows::author_for(&engine.store,&group.actor,Some(account))),
        "type":group.kind,"others":group.members.len().saturating_sub(1),"at":group.event.created_at.saturating_mul(1000)});
    row["actors"] = json!(
        group
            .display
            .iter()
            .map(|(actor, _)| super::super::note::author(&rows::author_for(
                &engine.store,
                actor,
                Some(account)
            )))
            .collect::<Vec<_>>()
    );
    row["acts"] = json!(
        group
            .display
            .iter()
            .map(|(_, event)| super::super::acts::act_ref(&engine.store, event, Some(account)))
            .collect::<Vec<_>>()
    );
    if let Some(note) = full_note(engine, id, Some(account)) {
        row["note"] = note;
    }
    // A reply or quote row also carries the followed person's own post, drawn as a notification draws a reply.
    if matches!(group.kind, "reply" | "quote")
        && let Some(source) = full_note(engine, &group.event.id, Some(account))
    {
        row["source"] = source;
    }
    let mut root = json!({"id":group.event.id});
    super::super::event_context::attach(&mut root, engine, Some(account), None, 1);
    if let Value::Array(links) = root["eventContext"].take() {
        row["eventContextRoot"] = root["id"].take();
        row["eventContext"] = Value::Array(links);
    }
    if group.kind == "reaction" {
        row["emoji"] = super::super::emoji::reaction(&engine.store, &group.event);
    }
    row
}
