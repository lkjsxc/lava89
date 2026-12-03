//! Bounded leases for exact act targets delivered by finite activity reads.
use serde_json::Value;
use std::collections::{BTreeSet, VecDeque};

const PAGES: usize = 8;
const IDS: usize = 800;
const TTL_MS: u64 = 5 * 60_000;

struct Page {
    client: u64,
    req: String,
    until: u64,
    ids: BTreeSet<String>,
}

#[derive(Default)]
pub(in crate::engine) struct Holds(VecDeque<Page>);

impl Holds {
    pub(in crate::engine) fn close(&mut self, client: u64, req: Option<&str>) {
        self.0
            .retain(|page| page.client != client || req.is_some_and(|req| page.req != req));
    }

    pub(in crate::engine) fn remember(&mut self, client: u64, req: &str, rows: &[Value], now: u64) {
        self.close(client, Some(req));
        self.0.retain(|page| page.until > now);
        let ids: BTreeSet<_> = rows
            .iter()
            .flat_map(|row| {
                std::iter::once(&row["act"])
                    .chain(row["acts"].as_array().into_iter().flatten())
                    .chain(
                        row["actors"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .map(|actor| &actor["act"]),
                    )
            })
            .filter_map(|act| act["id"].as_str())
            .filter(|id| lava89_protocol::is_event_id(id))
            .take(IDS)
            .map(str::to_owned)
            .collect();
        if !ids.is_empty() {
            if self.0.len() >= PAGES {
                self.0.pop_front();
            }
            self.0.push_back(Page {
                client,
                req: req.to_owned(),
                until: now.saturating_add(TTL_MS),
                ids,
            });
        }
    }

    pub(in crate::engine) fn ids(&self, now: u64) -> impl Iterator<Item = &String> {
        self.0
            .iter()
            .filter(move |page| page.until > now)
            .flat_map(|page| &page.ids)
    }
}

impl super::Engine {
    pub(super) fn activity_answer(
        &mut self,
        waiter: &super::Waiter,
        now: u64,
        pending: bool,
    ) -> super::Answer {
        let (rows, next, cursor, updates, window) = if waiter.request.selection.key().is_some() {
            super::super::wire::activity_rows::page(self, &waiter.request, now, pending)
        } else {
            (vec![], None, None, vec![], None)
        };
        self.activity_data
            .holds
            .remember(waiter.client, &waiter.req, &rows, now);
        super::Answer {
            client: waiter.client,
            req: waiter.req.clone(),
            rows,
            next,
            pending,
            failed: None,
            cursor,
            updates,
            window,
        }
    }
}
