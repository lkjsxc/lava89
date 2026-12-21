//! Six independent records per device account and route in the device budget.
use super::{
    Engine,
    protocol::{Query, Source},
    wire::RelayConfig,
};
use crate::store::Store;
use lava89_protocol::NostrFilter;
impl Engine {
    /// A single-owner convenience entry point for native engine hosts.
    pub fn discover_account(&mut self, account: Option<String>, relays: Vec<String>, now: u64) {
        self.discover_accounts(account.into_iter().collect(), relays, now);
    }
    /// Cached records never suppress refresh. Removed accounts release their wants.
    /// Budgeted device accounts, up to 16 discovery hints and 24 configured routes.
    pub fn discover_accounts(
        &mut self,
        mut accounts: Vec<String>,
        mut relays: Vec<String>,
        now: u64,
    ) {
        accounts.sort();
        accounts.dedup();
        accounts.truncate(super::accounts::DEVICE_SLOTS);
        relays.sort();
        relays.dedup();
        relays.truncate(16);
        if self.discovery_accounts == accounts && self.discovery_relays == relays {
            return;
        }
        self.discovery_accounts = accounts;
        self.discovery_relays = relays;
        let urls = self
            .network
            .relay_order
            .iter()
            .filter(|url| {
                self.network
                    .known
                    .get(*url)
                    .is_some_and(|r| r.read || r.write || r.search)
            })
            .cloned()
            .chain(self.discovery_relays.iter().cloned())
            .collect();
        let known = self
            .network
            .known
            .keys()
            .cloned()
            .collect::<std::collections::BTreeSet<_>>();
        self.network.configure_hints(urls, now);
        for (url, r) in &mut self.network.known {
            if !known.contains(url) {
                r.read = false;
                r.write = false;
                r.search = false;
            }
        }
        self.replan(now);
    }
    /// Explicit sign-in refreshes even completed or cursor-resumed requests.
    pub fn refresh_account(&mut self, account: &str, now: u64) {
        let ids: Vec<_> = self
            .network
            .requests
            .iter()
            .filter(|(_, r)| {
                r.members.contains("~account-discovery")
                    && r.filter
                        .authors
                        .as_ref()
                        .is_some_and(|a| a.iter().any(|a| a == account))
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            if let Some(r) = self.network.requests.remove(&id)
                && r.sent
            {
                self.network.close_group(&r.relay, &r.wire_id);
            }
        }
        self.replan(now);
    }
    /// One public head per saved account, shared with visible views.
    /// Hidden pages release the heads; account removal drops their ownership.
    pub(super) fn notification_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        if self.network.optimizer.hidden {
            return vec![];
        }
        self.discovery_accounts
            .iter()
            .map(|account| {
                let query = Query {
                    source: Source::Notifications,
                    account: Some(account.clone()),
                    ..Default::default()
                };
                (
                    format!("~notifications:{account}"),
                    super::query::filter(&self.store, &query),
                    query,
                )
            })
            .collect()
    }
    pub(super) fn discovery_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        if self.network.optimizer.hidden {
            return vec![];
        }
        self.discovery_accounts
            .iter()
            .flat_map(|account| {
                self.network.relay_order.iter().flat_map(move |relay| {
                    [0, 3, 10000, 10001, 10002, 10063].map(|kind| {
                        (
                            "~account-discovery".into(),
                            NostrFilter {
                                authors: Some(vec![account.clone()]),
                                kinds: Some(vec![kind]),
                                limit: Some(1),
                                ..Default::default()
                            },
                            Query {
                                source: Source::Relay,
                                target: Some(relay.clone()),
                                ..Default::default()
                            },
                        )
                    })
                })
            })
            .collect()
    }
}
/// Own-list discovery asks every route on every start, but a held list need not
/// come back: ask only for a strictly newer version. The live subscription still
/// delivers each later publication. A same-second version with a lower id from
/// another client is the one case missed, until that list's next edit.
pub(in crate::engine) fn newer_than_held(
    store: &Store,
    filter: &NostrFilter,
    members: &std::collections::BTreeSet<String>,
) -> Option<u64> {
    if !members.contains("~account-discovery") || filter.since.is_some() || filter.until.is_some() {
        return None;
    }
    let [author] = filter.authors.as_deref()? else {
        return None;
    };
    let [kind] = filter.kinds.as_deref()? else {
        return None;
    };
    Some(
        store
            .replaceable(author, *kind)?
            .created_at
            .saturating_add(1),
    )
}
/// Only this exact saved-account owner may use public view routing and batching.
pub(super) fn notification_watch(sub: &str, query: &Query) -> bool {
    query.source == Source::Notifications
        && query
            .account
            .as_deref()
            .is_some_and(|account| sub.strip_prefix("~notifications:") == Some(account))
}
pub(super) fn legacy_relays(store: &Store, account: &str) -> Option<(String, Vec<RelayConfig>)> {
    let event = store.replaceable(account, 3)?;
    let value: serde_json::Value = serde_json::from_str(&event.content).ok()?;
    let entries = value
        .as_object()?
        .iter()
        .filter_map(|(url, flags)| {
            let url = super::settings::strict_relay(url)?;
            let read = flags.get("read").and_then(|v| v.as_bool()).unwrap_or(true);
            let write = flags.get("write").and_then(|v| v.as_bool()).unwrap_or(true);
            (read || write).then_some(RelayConfig {
                url,
                read,
                write,
                search: false,
            })
        })
        .take(64)
        .collect::<Vec<_>>();
    (!entries.is_empty()).then(|| (event.id.clone(), entries))
}

/// NIP-65 may repeat a URL for separate read and write roles.
pub(super) fn merge_relays(entries: impl Iterator<Item = RelayConfig>) -> Vec<RelayConfig> {
    let mut merged: Vec<RelayConfig> = Vec::new();
    for entry in entries {
        if let Some(old) = merged.iter_mut().find(|old| old.url == entry.url) {
            old.read |= entry.read;
            old.write |= entry.write;
        } else if merged.len() < 64 {
            merged.push(entry);
        }
    }
    merged
}
