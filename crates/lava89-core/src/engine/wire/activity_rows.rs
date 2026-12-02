//! Bounded, tie-stable projection shared by cache and relay-settled answers.
use crate::engine::{
    Engine,
    activity_data::{self, Request, Selection},
    acts,
    protocol::Query,
    query, rows,
};
use lava89_protocol::{EventReferenceKind, NostrEvent};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashSet};

pub(super) fn full_note(engine: &Engine, id: &str, account: Option<&str>) -> Option<Value> {
    let event = engine.store.get(id)?;
    if super::visibility::nested_hidden(engine, account, &event) {
        return None;
    }
    let mut value = super::note::note(
        &rows::row_with_lists(&engine.store, &event, account, 0, &engine.private_lists),
        &engine.store,
        account,
    );
    super::quote_state::settle(&mut value, engine, account);
    Some(value)
}

pub(super) fn reference(event: &NostrEvent) -> Option<(String, &'static str)> {
    if let Some(id) =
        lava89_protocol::reply_parent(event).filter(|id| lava89_protocol::is_event_id(id))
    {
        return Some((id, "reply"));
    }
    lava89_protocol::event_references(event)
        .into_iter()
        .find(|r| r.kind == EventReferenceKind::Quote)
        .map(|r| (r.id, "quote"))
}

fn hidden(engine: &Engine, account: Option<&str>, event: &NostrEvent) -> bool {
    query::hidden_with_lists(
        &engine.store,
        &Query {
            account: account.map(str::to_owned),
            ..Default::default()
        },
        event,
        &engine.private_lists,
    )
    .is_some()
}

#[path = "activity_reactors.rs"]
mod reactor;
use reactor::reactors;
#[path = "activity_reposters.rs"]
mod reposter;
use reposter::reposters;
struct Group {
    event: crate::store::Event,
    actor: String,
    kind: &'static str,
    members: BTreeSet<String>,
    display: Vec<(String, crate::store::Event)>,
}
fn following(engine: &Engine, account: &str, now: u64) -> Vec<(String, Group)> {
    let authors: HashSet<_> = activity_data::follows(engine, account)
        .into_iter()
        .collect();
    if authors.is_empty() {
        return vec![];
    }
    let until = Some(now / 1000);
    let since = Some((now / 1000).saturating_sub(activity_data::WINDOW));
    let mut events = engine.store.feed_since(
        &crate::store::Query {
            authors: Some(authors.clone()),
            kinds: vec![1, 6, 7, 16],
            until,
            limit: activity_data::MAX_EVENTS,
            ..Default::default()
        },
        since,
    );
    // Receipts are provider-authored, not payer-authored.
    events.extend(engine.store.feed_since(
        &crate::store::Query {
            kinds: vec![9735],
            until,
            limit: activity_data::MAX_EVENTS,
            ..Default::default()
        },
        since,
    ));
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    let mut groups: BTreeMap<String, Group> = BTreeMap::new();
    for event in events.into_iter().take(activity_data::MAX_EVENTS) {
        let (actor, target, kind) = match event.kind {
            6 | 16 | 7 => {
                let Some(id) = acts::target(&event) else {
                    continue;
                };
                (
                    event.pubkey.clone(),
                    id,
                    if event.kind == 7 {
                        "reaction"
                    } else {
                        "repost"
                    },
                )
            }
            9735 => {
                let Some(zap) = engine.zaps.receipts.get(&engine.store, &event.id) else {
                    continue;
                };
                let crate::engine::zaps::Sender::Public { pubkey } = &zap.payer else {
                    continue;
                };
                let crate::engine::zaps::Target::Event { id } = &zap.target else {
                    continue;
                };
                (pubkey.clone(), id.clone(), "zap")
            }
            1 => {
                let Some((id, kind)) = reference(&event) else {
                    continue;
                };
                (event.pubkey.clone(), id, kind)
            }
            _ => continue,
        };
        if !authors.contains(&actor)
            || hidden(engine, Some(account), &event)
            || crate::engine::settings::list_has(
                &engine.store,
                &engine.private_lists,
                Some(account),
                10000,
                "p",
                &actor,
            )
        {
            continue;
        }
        let target = if acts::is_act(event.kind) {
            let chain = acts::from_target(&engine.store, &target);
            if !chain.trusted(engine) {
                continue;
            }
            let Some(id) = chain.note.map(|note| note.id.clone()).or(chain.missing) else {
                continue;
            };
            id
        } else {
            target
        };
        if engine
            .store
            .get(&target)
            .is_some_and(|note| super::visibility::nested_hidden(engine, Some(account), &note))
        {
            continue;
        }
        if let Some(group) = groups.get_mut(&target) {
            if group.members.insert(actor.clone()) && group.display.len() < 8 {
                group.display.push((actor, event));
            }
        } else {
            groups.insert(
                target,
                Group {
                    event: event.clone(),
                    display: vec![(actor.clone(), event)],
                    actor: actor.clone(),
                    kind,
                    members: BTreeSet::from([actor]),
                },
            );
        }
    }
    let mut out: Vec<_> = groups.into_iter().collect();
    out.sort_by(|(_, a), (_, b)| {
        (b.event.created_at, &b.event.id).cmp(&(a.event.created_at, &a.event.id))
    });
    out
}
pub(in crate::engine) fn missing(engine: &Engine, selection: &Selection, now: u64) -> Vec<String> {
    let Selection::Following { account } = selection else {
        return vec![];
    };
    following(engine, account, now)
        .into_iter()
        .take(120)
        .filter_map(|(id, _)| {
            (engine.store.get(&id).is_none()
                && !engine.store.verified_deleted(&id)
                && !engine.store.verified_expired(&id))
            .then_some(id)
        })
        .collect()
}
pub(in crate::engine) fn page(
    engine: &Engine,
    request: &Request,
    now: u64,
) -> (Vec<Value>, Option<usize>) {
    let offset = request.offset.min(activity_data::MAX_EVENTS);
    let limit = request.limit.unwrap_or(40).clamp(1, 100);
    match &request.selection {
        Selection::Reactors { id, account } => {
            reactors(engine, id, account.as_deref(), offset, limit)
        }
        Selection::Reposters { id, account } => {
            reposters(engine, id, account.as_deref(), offset, limit)
        }
        Selection::Following { account } => {
            let groups = following(engine, account, now);
            let next = (offset.saturating_add(limit) < groups.len()).then_some(offset + limit);
            let rows = groups.into_iter().skip(offset).take(limit).map(|(id, group)| {
                let mut row = json!({"kind":"following","key":id,"id":id,"actor":super::note::author(&rows::author(&engine.store,&group.actor)),
                    "type":group.kind,"others":group.members.len().saturating_sub(1),"at":group.event.created_at.saturating_mul(1000)});
                row["actors"] = json!(group.display.iter().map(|(actor, _)| super::note::author(&rows::author(&engine.store,actor))).collect::<Vec<_>>());
                row["acts"] = json!(group.display.iter().map(|(_, event)| super::acts::act_ref(&engine.store,event,Some(account))).collect::<Vec<_>>());
                if let Some(note) = full_note(engine, &id, Some(account)) { row["note"] = note; }
                let mut root = json!({"id":group.event.id});
                super::event_context::attach(&mut root, engine, Some(account), None, 1);
                if root["eventContext"].is_array() {
                    row["eventContextRoot"] = root["id"].clone();
                    row["eventContext"] = root["eventContext"].clone();
                }
                if group.kind == "reaction" { row["emoji"] = super::emoji::reaction(&engine.store,&group.event); }
                row
            }).collect();
            (rows, next)
        }
    }
}
