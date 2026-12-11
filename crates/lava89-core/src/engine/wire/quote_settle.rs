//! Delivered rows settle again when their view draws: placeholders resolve, counts update.
use super::Session;
use super::quote_state::{home_delivery, settle_for_query};
use crate::engine::Engine;
use serde_json::Value;

/// Rows on each side of the reader's row that every draw settles again.
const SETTLE_NEAR: usize = 60;
/// Other rows a draw settles again, in turn, so every row of a long window still catches up.
const SETTLE_SLICE: usize = 60;

/// Which of `len` delivered rows a draw settles again, with the reader at row `at` and the
/// rotating slice starting at `cursor`; and where the next slice starts. A window following
/// its head keeps every row it showed, up to 800, and settling all of them on every draw cost
/// more than anything else the Worker did once the app had been open a while.
pub(super) fn settle_span(len: usize, at: usize, cursor: usize) -> (impl Fn(usize) -> bool, usize) {
    let all = len <= 2 * SETTLE_NEAR + 1 + SETTLE_SLICE;
    let cursor = if len == 0 { 0 } else { cursor % len };
    let wanted = move |i: usize| {
        all || i.abs_diff(at) <= SETTLE_NEAR || (i + len - cursor) % len < SETTLE_SLICE
    };
    let next = if all {
        0
    } else {
        (cursor + SETTLE_SLICE) % len
    };
    (wanted, next)
}

impl Session {
    pub(super) fn settled_quote_patch(&mut self, sub: &str, e: &Engine) -> Vec<Value> {
        let query = self.queries.get(sub);
        let account = query.and_then(|q| q.account.as_deref());
        let Some(rows) = self.delivered.get_mut(sub) else {
            return vec![];
        };
        let reading = e.views.get(sub).and_then(|v| v.reading.as_deref());
        let at = reading
            .and_then(|id| {
                rows.iter().position(|row| {
                    row["id"].as_str() == Some(id) || row["note"]["id"].as_str() == Some(id)
                })
            })
            .unwrap_or(0);
        let cursor = self.settle_cursors.get(sub).copied().unwrap_or(0);
        let (wanted, next) = settle_span(rows.len(), at, cursor);
        if next == 0 {
            self.settle_cursors.remove(sub);
        } else {
            self.settle_cursors.insert(sub.into(), next);
        }
        let home = query.is_some_and(|q| q.source == "home");
        let mut ops = Vec::new();
        for (i, row) in rows.iter_mut().enumerate() {
            // The reader's own posts carry their sending state, and a quote still loading is
            // waiting to appear: those settle on every draw wherever they are.
            let urgent = (home && account.is_some() && row["author"]["pubkey"].as_str() == account)
                || row["quotes"]
                    .as_array()
                    .is_some_and(|quotes| quotes.iter().any(|q| q["state"] == "loading"));
            if !urgent && !wanted(i) {
                continue;
            }
            let before = row.clone();
            settle_for_query(row, e, query);
            if home {
                home_delivery(row, e, account);
            }
            if before != *row {
                ops.push(serde_json::json!({"op":"update","row":row}));
            }
        }
        ops
    }
}

#[cfg(test)]
mod settle_span_tests {
    use super::settle_span;

    #[test]
    fn short_windows_settle_every_row() {
        let (wanted, next) = settle_span(181, 0, 0);
        assert!((0..181).all(&wanted));
        assert_eq!(next, 0);
    }

    #[test]
    fn long_windows_settle_near_the_reader_and_every_row_in_turn() {
        let len = 800;
        let mut seen = vec![0usize; len];
        let mut cursor = 0;
        for _ in 0..len.div_ceil(60) {
            let (wanted, next) = settle_span(len, 400, cursor);
            let chosen: Vec<_> = (0..len).filter(|i| wanted(*i)).collect();
            assert!(chosen.len() <= 121 + 60);
            assert!((340..=460).all(&wanted));
            for i in chosen {
                seen[i] += 1;
            }
            cursor = next;
        }
        assert!(seen.iter().all(|n| *n > 0));
    }
}
