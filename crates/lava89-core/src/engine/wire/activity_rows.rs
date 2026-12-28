//! Bounded, tie-stable projection shared by cache and relay-settled answers.
use crate::engine::{
    Engine,
    activity_data::{self, Request, Selection},
    protocol::Query,
    query, rows,
};
use crate::store::Store;
use lava89_protocol::{EventReferenceKind, NostrEvent};
use serde_json::Value;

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

pub(super) fn reference(store: &Store, event: &NostrEvent) -> Option<(String, &'static str)> {
    if let Some(id) =
        crate::engine::thread::parent(store, event).filter(|id| lava89_protocol::is_event_id(id))
    {
        return Some((id, "reply"));
    }
    lava89_protocol::event_references(event)
        .into_iter()
        .find(|r| r.kind == EventReferenceKind::Quote)
        .map(|r| (r.id, "quote"))
}

pub(super) fn hidden(engine: &Engine, account: Option<&str>, event: &NostrEvent) -> bool {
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
#[path = "activity_frontier.rs"]
mod activity_frontier;
#[path = "activity_window.rs"]
mod activity_window;
#[path = "activity_following.rs"]
mod following;
#[path = "activity_napplet_picks.rs"]
mod napplet_picks;
pub(in crate::engine) use napplet_picks::target_filters as napplet_target_filters;
pub(super) use napplet_picks::targets as napplet_targets;

pub(in crate::engine) fn missing(engine: &Engine, request: &Request, now: u64) -> Vec<String> {
    let (Selection::Following { account } | Selection::ArticlePicks { account }) =
        &request.selection
    else {
        return vec![];
    };
    let articles = matches!(request.selection, Selection::ArticlePicks { .. });
    let groups = following::following(engine, account, now, articles);
    let (_, start, end) = request
        .window
        .as_ref()
        .map_or((0, 0, groups.len()), |w| activity_window::range(&groups, w));
    groups
        .into_iter()
        .skip(start)
        .take(end - start)
        .filter(|(id, group)| {
            request.window.is_some() || following::below(request.cursor.as_ref(), id, group)
        })
        .filter_map(|(id, _)| {
            (engine.store.get(&id).is_none()
                && !engine.store.verified_deleted(&id)
                && !engine.store.verified_expired(&id))
            .then_some(id)
        })
        .take(120)
        .collect()
}

/// One Activity page: rows, next offset, next cursor, held rows and the window summary.
pub(in crate::engine) type Page = (
    Vec<Value>,
    Option<usize>,
    Option<activity_data::Cursor>,
    Vec<Value>,
    Option<Value>,
);

pub(in crate::engine) fn page(engine: &Engine, request: &Request, now: u64, pending: bool) -> Page {
    let offset = request.offset.min(activity_data::MAX_EVENTS);
    let limit = request.limit.unwrap_or(40).clamp(1, 100);
    let (rows, next) = match &request.selection {
        Selection::Reactors { id, account } => {
            reactors(engine, id, account.as_deref(), offset, limit)
        }
        Selection::Reposters { id, account } => {
            reposters(engine, id, account.as_deref(), offset, limit)
        }
        Selection::ArticlePicks { account } => {
            let notes = following::following(engine, account, now, true)
                .into_iter()
                .filter(|(id, _)| engine.store.get(id).is_some())
                .skip(offset)
                .take(limit + 1)
                .filter_map(|(id, _)| full_note(engine, &id, Some(account)))
                .collect::<Vec<_>>();
            let next = (notes.len() > limit).then_some(offset + limit);
            (notes.into_iter().take(limit).collect(), next)
        }
        Selection::NappletPicks { account } => {
            return napplet_picks::page(engine, account, now, limit, pending);
        }
        Selection::Following { account } => {
            return following::page(engine, account, request, now, offset, limit);
        }
    };
    (rows, next, None, vec![], None)
}
