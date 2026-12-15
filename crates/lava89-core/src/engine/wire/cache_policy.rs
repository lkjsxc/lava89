//! Only public projections may survive outside an unlocked Worker session.
use super::{Output, Session};
use crate::engine::Engine;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotWindow {
    max_age_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    through: Option<u64>,
}

impl Session {
    pub(super) fn public_cache_allowed(&self, sub: &str, engine: &Engine) -> bool {
        self.queries
            .get(sub)
            .and_then(|query| query.convert())
            .is_some_and(|query| {
                crate::engine::profile_more::mode(&query).is_none()
                    && query.source != crate::engine::protocol::Source::Zaps
                    // Calendar rows are a scope over the store, not a stable note window.
                    && query.source != crate::engine::protocol::Source::Calendar
                    // Live states age with the clock; a saved "on air" would be stale.
                    && !matches!(
                        query.source,
                        crate::engine::protocol::Source::Live
                            | crate::engine::protocol::Source::Stream
                    )
                    // Badge rows carry award lookup progress, not a stable public snapshot.
                    && query.source != crate::engine::protocol::Source::Badges
                    // Pack rows are a scope over the store, not a stable note window.
                    && crate::engine::follow_packs::scope(&query).is_none()
                    && (query.source != crate::engine::protocol::Source::Custom
                        || crate::engine::custom_feed::stable_snapshot(&query))
                    && crate::engine::public_reads::allowed(
                        &engine.store,
                        &engine.private_lists,
                        &query,
                    )
            })
    }

    pub(super) fn cache_policy(
        &mut self,
        sub: Option<&str>,
        output: &mut Vec<Output>,
        engine: &Engine,
    ) {
        let Some(sub) = sub else { return };
        if !self.queries.contains_key(sub) {
            return;
        }
        let allow = self.public_cache_allowed(sub, engine);
        if !allow {
            self.cache_held.remove(sub);
        }
        if self.cache_policies.get(sub) == Some(&allow) {
            return;
        }
        self.cache_policies.insert(sub.to_owned(), allow);
        output.insert(
            0,
            Output::CachePolicy {
                sub: sub.to_owned(),
                allow,
                snapshot_window: self
                    .view(sub, engine)
                    .filter(|view| allow && crate::engine::even_history::merged(view))
                    .map(|view| SnapshotWindow {
                        max_age_ms: crate::engine::even_history::PREVIEW_SECONDS * 1000,
                        through: view.query.filters.until.map(|at| at.saturating_mul(1000)),
                    }),
            },
        );
    }
}

#[cfg(test)]
#[path = "cache_policy_test.rs"]
mod tests;
