//! Bounded selectors and verified revision aliases for follow-network napplet discovery.
use super::{Engine, NostrFilter, plan};
use crate::napplet::Manifest;
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrEvent;
use std::collections::{BTreeMap, VecDeque};

// Catalog-sized author budget; targeted selectors are batched separately.
const AUTHORS: usize = 240;
const ALIASES: usize = 512;
#[derive(Default)]
pub(super) struct Aliases(VecDeque<(String, String)>);
impl Aliases {
    pub(super) fn remember(&mut self, event: &NostrEvent) {
        if !matches!(event.kind, 15129 | 35129) {
            return;
        }
        let Ok(manifest) = Manifest::from_verified(event) else {
            return;
        };
        let coordinate = format!(
            "{}:{}:{}",
            manifest.kind, manifest.author, manifest.identifier
        );
        // NIP-19 encoding already bounds the identifier; do not retain event payloads.
        self.0.retain(|(id, _)| id != &event.id);
        if self.0.len() >= ALIASES {
            self.0.pop_front();
        }
        self.0.push_back((event.id.clone(), coordinate));
    }
    pub(super) fn get(&self, id: &str) -> Option<Coordinate> {
        self.0
            .iter()
            .find(|(key, _)| key == id)
            .and_then(|(_, value)| Coordinate::parse(value).ok())
    }
}
impl Engine {
    /// Admit public, verified manifest proofs from the browser without attributing them to a relay.
    pub fn admit_napplet_manifest(
        &mut self,
        value: &serde_json::Value,
    ) -> Result<Manifest, crate::napplet::Fault> {
        use crate::store::Inserted;
        let (manifest, event) = Manifest::verified_event(value)?;
        if self
            .store
            .lease(&event.id)
            .is_some_and(|lease| lease.matches(&event))
        {
            return Ok(manifest);
        }
        self.read_contexts.changed(&event);
        let (outcome, lease) = self.store.insert_leased(event, None);
        self.note_napplet_revision(&outcome, lease.as_ref());
        if matches!(
            outcome,
            Inserted::New | Inserted::Replaced | Inserted::Stale
        ) {
            if let Some(lease) = lease {
                self.pending.push_lease(lease);
            }
            for view in self.views.values_mut() {
                view.dirty = true;
            }
        }
        Ok(manifest)
    }

    pub(super) fn next_napplet_stage(
        &self,
        stage: &mut u8,
        account: &str,
        now: u64,
    ) -> Option<Vec<NostrFilter>> {
        while *stage < 2 {
            *stage += 1;
            let filters = super::super::wire::activity_rows::napplet_target_filters(
                self,
                account,
                now,
                *stage == 2,
            );
            if !filters.is_empty() {
                return Some(filters);
            }
        }
        None
    }
    pub(in crate::engine) fn remember_napplet_revision(&mut self, event: &NostrEvent) {
        self.activity_data.napplet_aliases.remember(event);
    }
    pub(in crate::engine) fn note_napplet_revision(
        &mut self,
        outcome: &crate::store::Inserted,
        lease: Option<&crate::store::compact::Lease>,
    ) {
        use crate::store::Inserted;
        if matches!(
            outcome,
            Inserted::New | Inserted::Replaced | Inserted::Stale
        ) && let Some(lease) = lease
            && matches!(lease.kind, 15129 | 35129)
        {
            self.remember_napplet_revision(&lease.materialize());
        }
    }
    pub(in crate::engine) fn napplet_revision_address(&self, id: &str) -> Option<Coordinate> {
        self.activity_data.napplet_aliases.get(id)
    }
}

pub(super) fn initial(engine: &Engine, account: &str, until: Option<u64>) -> Vec<NostrFilter> {
    if engine.store.replaceable_lease(account, 3).is_none() {
        return vec![NostrFilter {
            kinds: Some(vec![3]),
            authors: Some(vec![account.to_owned()]),
            limit: Some(1),
            until,
            ..Default::default()
        }];
    }
    let mut authors = plan::follows(engine, account);
    authors.truncate(AUTHORS);
    if authors.is_empty() {
        return vec![];
    }
    vec![
        // NIP-25 a-only reactions need this bounded activity read because NIP-01
        // cannot select a tag by prefix.
        NostrFilter {
            authors: Some(authors.clone()),
            kinds: Some(vec![7, 16]),
            limit: Some(super::LIMIT),
            until,
            ..Default::default()
        },
        // Avoid burying uncommon napplet reactions under general activity.
        NostrFilter {
            authors: Some(authors.clone()),
            kinds: Some(vec![7, 16]),
            tags: BTreeMap::from([(
                "k".into(),
                vec!["35129".into(), "15129".into(), "5129".into()],
            )]),
            limit: Some(super::LIMIT),
            until,
            ..Default::default()
        },
        // Keep followed deletions in the bounded activity read, even on a relay that retains kind 7.
        NostrFilter {
            authors: Some(authors.clone()),
            kinds: Some(vec![5]),
            limit: Some(64),
            until,
            ..Default::default()
        },
        // The same author/kind/limit as the existing napplet catalog.
        NostrFilter {
            authors: Some(authors),
            kinds: Some(vec![35129, 15129]),
            limit: Some(64),
            until,
            ..Default::default()
        },
    ]
}
