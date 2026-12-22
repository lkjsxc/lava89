use super::Query;
use crate::store::{Event, Store};
use lava89_protocol::{NostrFilter, matches_filter};
use serde_json::Value;
use std::collections::BTreeSet;

pub(super) mod applet;
pub(super) mod catalog;
mod leaves;
mod lists;
mod merge;
#[cfg(test)]
mod network_tests;
pub(super) mod runtime;
#[cfg(test)]
mod tests;

const MAX_BYTES: usize = 16_384;
const MAX_DEPTH: usize = 8;
const MAX_NODES: usize = 64;
const MAX_WANTS: usize = 16;
const MAX_AUTHORS: usize = 600;
use crate::plan::MAX_RELAYS;

#[derive(Clone, Debug, Default)]
pub(super) struct Branch {
    pub filter: NostrFilter,
    pub relays: Option<Vec<String>>,
    extra: Vec<NostrFilter>,
    without: Vec<std::sync::Arc<Branch>>,
}

impl Branch {
    pub(super) fn new(filter: NostrFilter) -> Self {
        Self {
            filter,
            ..Self::default()
        }
    }

    pub(super) fn matches(&self, store: &Store, event: &Event) -> bool {
        matches_event(event, &self.filter)
            && self.extra.iter().all(|filter| matches_event(event, filter))
            && self.relays.as_ref().is_none_or(|relays| {
                store
                    .seen_on(&event.id)
                    .iter()
                    .any(|relay| relays.contains(relay))
            })
            && !self
                .without
                .iter()
                .any(|branch| branch.matches(store, event))
    }
}

fn matches_event(event: &Event, filter: &NostrFilter) -> bool {
    matches_filter(event, filter)
        && filter.search.as_ref().is_none_or(|search| {
            let text = event.content.to_lowercase();
            search
                .split_whitespace()
                .all(|word| text.contains(&word.to_lowercase()))
        })
}

#[derive(Default)]
pub(super) struct Plan {
    pub branches: Vec<Branch>,
    pub lists: Vec<NostrFilter>,
    pub unsupported: BTreeSet<String>,
    pub error: Option<&'static str>,
}

type Nodes = Result<Option<Vec<Branch>>, &'static str>;

pub(super) fn compile(store: &Store, query: &Query) -> Plan {
    if let Some(read) = query.filters.applet.as_ref() {
        return applet::plan(read);
    }
    let Some(feed) = query.filters.custom_feed.as_ref() else {
        return Plan {
            error: Some("invalid"),
            ..Plan::default()
        };
    };
    if feed.to_string().len() > MAX_BYTES {
        return Plan {
            error: Some("size"),
            ..Plan::default()
        };
    }
    let mut builder = Builder {
        store,
        owner: query.account.as_deref(),
        now: query
            .filters
            .custom_clock
            .unwrap_or_else(|| store.clock_seconds()),
        plan: Plan::default(),
        nodes: 0,
    };
    match builder.node(feed, 1) {
        Ok(branches) => {
            builder.plan.branches = branches
                .unwrap_or_default()
                .into_iter()
                .filter_map(|branch| {
                    merge::cross(
                        branch,
                        Branch::new(NostrFilter {
                            since: query.filters.since,
                            until: query.filters.until,
                            authors: super::rich::authors(store, query),
                            limit: Some(200),
                            ..Default::default()
                        }),
                    )
                })
                .collect();
            if builder.plan.branches.len() + builder.plan.lists.len() > MAX_WANTS {
                return Plan {
                    error: Some("wants"),
                    ..Plan::default()
                };
            }
            // A union cannot multiply the socket budget by the number of branches.
            let routes: BTreeSet<_> = builder
                .plan
                .branches
                .iter()
                .flat_map(|branch| branch.relays.iter().flatten())
                .collect();
            if routes.len() > MAX_RELAYS {
                return Plan {
                    error: Some("relays"),
                    ..Plan::default()
                };
            }
            builder.plan
        }
        Err(error) => Plan {
            error: Some(error),
            ..Plan::default()
        },
    }
}

struct Builder<'a> {
    store: &'a Store,
    owner: Option<&'a str>,
    now: u64,
    plan: Plan,
    nodes: usize,
}

impl Builder<'_> {
    fn node(&mut self, feed: &Value, depth: usize) -> Nodes {
        self.nodes += 1;
        if depth > MAX_DEPTH {
            return Err("depth");
        }
        if self.nodes > MAX_NODES {
            return Err("nodes");
        }
        let (kind, args) = feed
            .as_array()
            .and_then(|parts| parts.split_first())
            .and_then(|(kind, args)| Some((kind.as_str()?, args)))
            .ok_or("invalid")?;
        match kind {
            "global" if args.is_empty() => Ok(Some(vec![Branch::default()])),
            "union" | "intersection" | "difference" => self.group(kind, args, depth),
            _ => self.leaf(kind, args),
        }
    }

    fn group(&mut self, kind: &str, args: &[Value], depth: usize) -> Nodes {
        if args.is_empty() {
            return Ok(Some(vec![]));
        }
        let mut branches: Option<Vec<Branch>> = None;
        for (index, child) in args.iter().enumerate() {
            let next = self.node(child, depth + 1)?;
            if kind == "difference" && index == 0 && next.is_none() {
                return Ok(None);
            }
            let Some(next) = next else {
                continue;
            };
            let Some(current) = branches.take() else {
                branches = Some(next);
                continue;
            };
            let mut current = current;
            if kind == "difference" {
                let excluded: Vec<_> = next.into_iter().map(std::sync::Arc::new).collect();
                for branch in &mut current {
                    branch.without.extend(excluded.iter().cloned());
                }
            } else if kind == "union" {
                current.extend(next);
            } else {
                current = merge::intersection(current, next)?;
            }
            if current.len() > MAX_WANTS {
                return Err("wants");
            }
            branches = Some(current);
        }
        Ok(branches)
    }

    fn unsupported(&mut self, feature: &str) -> Nodes {
        self.plan.unsupported.insert(feature.to_owned());
        Ok(None)
    }
}

// Relative dates are re-evaluated when a view opens. Replaying an older frame could show
// rows outside the requested dates before the Worker has accepted the new query.
pub(super) fn stable_snapshot(query: &Query) -> bool {
    fn tree(value: &Value, depth: usize) -> bool {
        if depth > MAX_DEPTH {
            return false;
        }
        let Some((kind, args)) = value.as_array().and_then(|parts| parts.split_first()) else {
            return false;
        };
        match kind.as_str() {
            Some("created_at") => args.iter().all(|part| part.get("relative").is_none()),
            Some("union" | "intersection" | "difference") => {
                args.iter().all(|part| tree(part, depth + 1))
            }
            Some(_) => true,
            None => false,
        }
    }
    query
        .filters
        .custom_feed
        .as_ref()
        .is_some_and(|value| tree(value, 1))
}
