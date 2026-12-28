//! Bounded relay selectors for activity reads.
use super::{Cursor, LIMIT, MAX_AUTHORS, Request, Selection};
use crate::engine::{
    Engine,
    protocol::{Query, Source},
};
use lava89_protocol::NostrFilter;
use std::collections::BTreeMap;
impl Selection {
    pub(super) fn deadline(&self) -> u64 {
        if matches!(self, Self::NappletPicks { .. }) {
            6_000
        } else {
            8_000
        }
    }
    pub(super) fn key(&self) -> Option<String> {
        match self {
            Self::Reactors { id, .. } if lava89_protocol::is_event_id(id) => {
                Some(format!("~activity:reactors:{id}"))
            }
            Self::Reposters { id, .. } if lava89_protocol::is_event_id(id) => {
                Some(format!("~activity:reposters:{id}"))
            }
            Self::Following { account } if lava89_protocol::is_pubkey(account) => {
                Some(format!("~activity:following:{account}"))
            }
            Self::ArticlePicks { account } if lava89_protocol::is_pubkey(account) => {
                Some(format!("~activity:article-picks:{account}"))
            }
            Self::NappletPicks { account } if lava89_protocol::is_pubkey(account) => {
                Some(format!("~activity:napplet-picks:{account}"))
            }
            _ => None,
        }
    }
    pub(super) fn query(&self) -> Query {
        // The same routes and author coverage logic used by Home.
        match self {
            Self::Reactors { account, .. } | Self::Reposters { account, .. } => Query {
                source: Source::Emoji,
                account: account.clone(),
                ..Default::default()
            },
            Self::Following { account }
            | Self::ArticlePicks { account }
            | Self::NappletPicks { account } => Query {
                source: Source::Home,
                account: Some(account.clone()),
                ..Default::default()
            },
        }
    }
}
pub(in crate::engine) fn follows(engine: &Engine, account: &str) -> Vec<String> {
    let mut authors = engine.store.follows(account).unwrap_or_default();
    authors.retain(|key| key != account && lava89_protocol::is_pubkey(key));
    authors.sort();
    authors.dedup();
    authors.truncate(MAX_AUTHORS);
    authors
}
impl Request {
    pub(super) fn key(&self) -> Option<String> {
        let mut key = self.selection.key()?;
        if matches!(self.selection, Selection::Following { .. })
            && let Some(cursor) = &self.cursor
        {
            // The head sentinel is stable; same-second history reads coalesce.
            key.push_str(&format!(":{}", cursor.at / 1000));
        }
        Some(key)
    }
}
pub(super) fn initial(
    engine: &Engine,
    selection: &Selection,
    cursor: Option<&Cursor>,
    now: u64,
) -> Vec<NostrFilter> {
    let until = Some(cursor.map_or(now, |c| c.at.min(now)) / 1000);
    match selection {
        Selection::Reactors { id, .. } => vec![NostrFilter {
            kinds: Some(vec![7]),
            tags: BTreeMap::from([("e".into(), vec![id.clone()])]),
            limit: Some(LIMIT),
            until,
            ..Default::default()
        }],
        Selection::Reposters { id, .. } => vec![NostrFilter {
            kinds: Some(vec![6, 16]),
            tags: BTreeMap::from([("e".into(), vec![id.clone()])]),
            limit: Some(LIMIT),
            until,
            ..Default::default()
        }],
        Selection::NappletPicks { account } => super::napplet::initial(engine, account, until),
        Selection::Following { account } | Selection::ArticlePicks { account } => {
            if engine.store.replaceable_lease(account, 3).is_none() {
                return vec![NostrFilter {
                    kinds: Some(vec![3]),
                    authors: Some(vec![account.clone()]),
                    limit: Some(1),
                    until,
                    ..Default::default()
                }];
            }
            let authors = follows(engine, account);
            let kinds = if matches!(selection, Selection::ArticlePicks { .. }) {
                vec![7]
            } else {
                vec![1, 6, 7, 16, 1111]
            };
            // Same ordinary Home author chunk (400); no unbounded per-person lookups.
            authors
                .chunks(400)
                .flat_map(|chunk| {
                    [
                        NostrFilter {
                            authors: Some(chunk.to_vec()),
                            kinds: Some(kinds.clone()),
                            until,
                            limit: Some(LIMIT),
                            ..Default::default()
                        },
                        // Public NIP-57 payer hints; signed receipt authorization is still mandatory.
                        NostrFilter {
                            kinds: Some(vec![9735]),
                            tags: BTreeMap::from([("P".into(), chunk.to_vec())]),
                            until,
                            limit: Some(LIMIT),
                            ..Default::default()
                        },
                    ]
                })
                .collect()
        }
    }
}

// The receipt tag is a discovery hint, never attribution. Existing provider
// verification owns the proof and its network/HTTP limits.
pub(super) fn zap_targets(
    engine: &Engine,
    selection: &Selection,
    cursor: Option<&Cursor>,
    now: u64,
) -> Vec<crate::engine::zaps::Target> {
    let (Selection::Following { account } | Selection::ArticlePicks { account }) = selection else {
        return vec![];
    };
    let authors: std::collections::HashSet<_> = follows(engine, account).into_iter().collect();
    if authors.is_empty() {
        return vec![];
    }
    let mut targets = std::collections::BTreeSet::new();
    let query = crate::store::Query {
        kinds: vec![9735],
        until: Some(cursor.map_or(now, |c| c.at.min(now)) / 1000),
        limit: engine.store.len(),
        ..Default::default()
    };
    for raw in engine.store.feed_iter_since(&query, None) {
        if raw.tags.iter().any(|tag| {
            tag.first().is_some_and(|v| v == "P") && tag.get(1).is_some_and(|v| authors.contains(v))
        }) && let Some(target) = crate::engine::zap_visible::receipt_target(&raw)
            && !matches!(target, crate::engine::zaps::Target::Profile { .. })
        {
            targets.insert(target);
            if targets.len() >= 24 {
                break;
            }
        }
    }
    targets.into_iter().collect()
}

impl Engine {
    pub(in crate::engine) fn activity_zap_demand(
        &self,
        now: u64,
    ) -> Vec<(String, Vec<crate::engine::zaps::Target>)> {
        self.activity_data
            .pending
            .iter()
            .map(|(key, entry)| {
                (
                    key.clone(),
                    zap_targets(self, &entry.selection, entry.cursor.as_ref(), now),
                )
            })
            .filter(|(_, targets)| !targets.is_empty())
            .collect()
    }
}
