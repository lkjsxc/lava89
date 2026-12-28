//! Group the bounded retained store before taking a time page; older actors update the same group.
use super::activity_window::row;
use super::{hidden, reference};
use crate::engine::{
    Engine,
    activity_data::{self, Cursor, Request},
    acts,
};
use std::collections::{BTreeMap, BTreeSet, HashSet};
pub(super) struct Group {
    pub(super) event: crate::store::Event,
    pub(super) actor: String,
    pub(super) kind: &'static str,
    pub(super) members: BTreeSet<String>,
    pub(super) display: Vec<(String, crate::store::Event)>,
}
pub(super) fn following(
    engine: &Engine,
    account: &str,
    now: u64,
    articles: bool,
) -> Vec<(String, Group)> {
    let authors: HashSet<_> = activity_data::follows(engine, account)
        .into_iter()
        .collect();
    if authors.is_empty() {
        return vec![];
    }
    let until = Some(now / 1000);
    let mut events = engine.store.feed(&crate::store::Query {
        authors: Some(authors.clone()),
        kinds: if articles {
            vec![7]
        } else {
            vec![1, 6, 7, 16, 1111]
        },
        until,
        limit: engine.store.len(),
        ..Default::default()
    });
    // Receipts are provider-authored, not payer-authored.
    events.extend(engine.store.feed(&crate::store::Query {
        kinds: vec![9735],
        until,
        limit: engine.store.len(),
        ..Default::default()
    }));
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    let mut groups: BTreeMap<String, Group> = BTreeMap::new();
    for event in events {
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
                let Some(id) = zap
                    .target
                    .reference(&engine.store)
                    .filter(|id| lava89_protocol::is_event_id(id))
                else {
                    continue;
                };
                (pubkey.clone(), id, "zap")
            }
            1 | 1111 => {
                let Some((id, kind)) = reference(&engine.store, &event) else {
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
        let target = if !articles && acts::is_act(event.kind) {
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
        if engine.store.get(&target).is_some_and(|note| {
            (articles && note.kind != 30023)
                || super::super::visibility::nested_hidden(engine, Some(account), &note)
        }) {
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
    out.sort_by(|(a_id, a), (b_id, b)| {
        b.event
            .created_at
            .cmp(&a.event.created_at)
            .then_with(|| a_id.cmp(b_id))
    });
    out
}

pub(super) fn below(cursor: Option<&Cursor>, id: &str, group: &Group) -> bool {
    let at = group.event.created_at.saturating_mul(1000);
    cursor.is_none_or(|c| at < c.at || (at == c.at && id > c.key.as_str()))
}
fn position(id: &str, group: &Group) -> Cursor {
    Cursor {
        at: group.event.created_at.saturating_mul(1000),
        key: id.into(),
    }
}
pub(super) fn page(
    engine: &Engine,
    account: &str,
    request: &Request,
    now: u64,
    offset: usize,
    limit: usize,
) -> super::Page {
    let groups = following(engine, account, now, false);
    if let Some(window) = &request.window {
        let (rows, result) = super::activity_window::project(engine, account, &groups, window, now);
        let cursor = request
            .cursor
            .as_ref()
            .and_then(|c| super::activity_frontier::next(engine, account, c, now));
        return (rows, None, cursor, vec![], Some(result));
    }
    // Refresh previously delivered groups only when the retained membership changed.
    let known: BTreeMap<_, _> = request
        .known
        .iter()
        .take(activity_data::MAX_EVENTS)
        .map(|k| (k.key.as_str(), k))
        .collect();
    let updates = groups
        .iter()
        .filter(|(id, g)| {
            known.get(id.as_str()).is_some_and(|k| {
                k.at != g.event.created_at.saturating_mul(1000)
                    || k.others != g.members.len().saturating_sub(1)
                    || k.actors
                        .iter()
                        .map(String::as_str)
                        .ne(g.display.iter().map(|(a, _)| a.as_str()))
            })
        })
        .map(|(id, g)| row(engine, account, id, g))
        .collect();
    let Some(cursor) = &request.cursor else {
        let next = (offset.saturating_add(limit) < groups.len()).then_some(offset + limit);
        let rows = groups
            .iter()
            .skip(offset)
            .take(limit)
            .map(|(id, g)| row(engine, account, id, g))
            .collect();
        return (rows, next, None, updates, None);
    };
    let frontier = super::activity_frontier::frontier(engine, account, cursor.at.min(now) / 1000);
    let eligible: Vec<_> = groups
        .iter()
        .filter(|(id, g)| {
            below(Some(cursor), id, g) && frontier.is_none_or(|at| g.event.created_at >= at)
        })
        .take(limit + 1)
        .collect();
    let next = if eligible.len() > limit {
        let (id, g) = eligible[limit - 1];
        Some(position(id, g))
    } else {
        frontier.and_then(|at| {
            // Inclusive relay timestamps overlap the previous batch. A saturated single-second
            // batch cannot be paged further with NIP-01; move one second back rather than loop.
            let next = if at >= cursor.at / 1000 {
                at.checked_sub(1)?
            } else {
                at
            };
            Some(Cursor {
                at: next.saturating_mul(1000),
                key: String::new(),
            })
        })
    };
    let rows = eligible
        .into_iter()
        .take(limit)
        .map(|(id, g)| row(engine, account, id, g))
        .collect();
    (rows, None, next, updates, None)
}
