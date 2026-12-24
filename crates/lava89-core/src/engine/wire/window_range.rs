//! Where a subscription's window falls among its projected rows.
use super::super::Session;
use crate::engine::{Engine, windows::HEAD_ROWS};
use serde_json::Value;

impl Session {
    /// Once the loaded tail was delivered its place is the window's size (see `Engine::render`).
    pub(in super::super) fn settle_head_tail(&mut self, sub: &str) {
        let placed = self.head_tails.get(sub).and_then(|tail| {
            let rows = self.delivered.get(sub)?;
            rows.iter()
                .position(|row| row["key"].as_str() == Some(tail))
        });
        if let (Some(at), Some((_, _, after))) = (placed, self.windows.get_mut(sub)) {
            *after = (*after).max(at + 1).min(HEAD_ROWS);
            self.head_tails.remove(sub);
        }
    }

    pub(in super::super) fn source_position(
        &self,
        sub: &str,
        e: &Engine,
        rows: &[Value],
        key: &str,
    ) -> usize {
        rows.iter()
            .position(|row| row["key"].as_str() == Some(key))
            .unwrap_or_else(|| {
                if self.view(sub, e).is_some_and(|view| {
                    crate::engine::even_history::holds_anchor(&e.store, view, key)
                }) {
                    rows.len()
                } else {
                    0
                }
            })
    }

    pub(in super::super) fn source_range(
        &self,
        sub: &str,
        e: &Engine,
        rows: &[Value],
    ) -> (usize, usize) {
        let Some((anchor, before, after)) = self.windows.get(sub) else {
            return (0, 50);
        };
        let position = |key: &str| rows.iter().position(|r| r["key"].as_str() == Some(key));
        if let Some(tail) = self.head_tails.get(sub) {
            let through = position(tail).map_or(0, |i| i + 1);
            return (0, (*after).max(through).min(HEAD_ROWS));
        }
        let at = anchor
            .as_deref()
            .map_or(0, |key| self.source_position(sub, e, rows, key));
        (at.saturating_sub(*before), at.saturating_add(*after))
    }
}
