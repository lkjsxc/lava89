//! Public live arrival hints contain only identifiers and authorized notification owners.
use super::Output;
use crate::engine::{
    Engine,
    protocol::{Query, Source},
    query,
};
use serde_json::json;

pub(super) fn project(engine: &Engine, id: &str) -> Option<Output> {
    let event = engine.store.get(id)?;
    let accounts: Vec<_> = engine
        .discovery_accounts
        .iter()
        .filter(|account| {
            let q = Query {
                source: Source::Notifications,
                account: Some((*account).clone()),
                ..Default::default()
            };
            lava89_protocol::matches_filter(&event, &query::filter(&engine.store, &q))
                && super::notification_subject::Reader::new(engine, account)
                    .subject(&event)
                    .is_some()
        })
        .collect();
    let note = matches!(event.kind, 1 | 42 | 1068 | 1111);
    (note || !accounts.is_empty()).then(|| {
        Output::LiveArrival(json!({
            "id": id, "note": note, "accounts": accounts,
        }))
    })
}
