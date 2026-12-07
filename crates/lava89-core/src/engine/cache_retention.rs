//! Visible read dependencies and reuse observations shared with durable metadata.
use super::super::{
    Engine,
    protocol::Source,
    rows::{Row, Segment},
};
use crate::cache::{MetadataAccess, Record};
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Inputs {
    pub own: BTreeSet<String>,
    pub held: BTreeSet<String>,
    pub visible: BTreeSet<String>,
    pub affinity: BTreeMap<String, u64>,
}

fn authors(row: &Row, out: &mut BTreeSet<String>) {
    if row.hidden_reason.is_some() {
        return;
    }
    out.insert(row.author.pubkey.clone());
    out.extend(row.reposts.iter().map(|author| author.pubkey.clone()));
    if let Some(author) = row.reply.as_ref().and_then(|reply| reply.author.as_ref()) {
        out.insert(author.pubkey.clone());
    }
    for part in &row.content {
        match part {
            Segment::Mention { author } => {
                out.insert(author.pubkey.clone());
            }
            Segment::Quote { row: Some(row), .. } => authors(row, out),
            _ => {}
        }
    }
}

impl Engine {
    pub(super) fn retention_inputs(&self) -> Inputs {
        self.retention_inputs_for(None)
    }

    fn retention_inputs_for(&self, metadata: Option<&BTreeSet<String>>) -> Inputs {
        let mut own: BTreeSet<_> = self.discovery_accounts.iter().cloned().collect();
        own.extend(self.saved_retention_accounts.iter().cloned());
        own.extend(
            self.views
                .values()
                .filter_map(|view| view.query.account.clone()),
        );
        let mut held: BTreeSet<_> = self
            .views
            .values()
            .flat_map(|view| view.rows.iter().map(|row| row.id.clone()))
            .collect();
        held.extend(self.activity_data.holds.ids(self.network.now).cloned());
        let mut visible = BTreeSet::new();
        let mut affinity = BTreeMap::new();
        for view in self.views.values().filter(|view| view.visible) {
            for row in &view.rows {
                authors(row, &mut visible);
                let Some(event) = self.store.get(&row.id) else {
                    continue;
                };
                if super::super::acts::is_act(event.kind) {
                    let chain = super::super::acts::resolve(&self.store, &event);
                    held.extend(chain.links.iter().map(|act| act.id.clone()));
                }
                if row.reposts.is_empty() {
                    continue;
                }
                // Hold the latest visible repost for each actor shown in the note.
                let reposts = super::super::acts::reposts(&self.store, &row.id).collect::<Vec<_>>();
                for actor in row.reposts.iter().take(3) {
                    if let Some(act) = reposts
                        .iter()
                        .filter(|act| act.pubkey == actor.pubkey)
                        .max_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)))
                    {
                        held.insert(act.id.clone());
                    }
                }
            }
            if matches!(
                view.query.source,
                Source::Profile | Source::TheirHome | Source::Pins
            ) && let Some(target) = &view.query.target
            {
                visible.insert(target.clone());
                if matches!(view.query.source, Source::Profile | Source::Pins)
                    && let Some(list) = self.store.replaceable_lease(target, 10001)
                {
                    held.insert(list.id_hex());
                }
            }
            if view.query.source == Source::TheirHome
                && let Some(target) = &view.query.target
            {
                // Public follows and mutes are read dependencies, never account authority.
                if metadata.is_none_or(|authors| authors.contains(target)) {
                    affinity.insert(target.clone(), 64);
                }
                for person in self
                    .store
                    .follow_keys(target)
                    .unwrap_or_default()
                    .iter()
                    .take(6000)
                {
                    if metadata.is_none_or(|authors| authors.contains(person)) {
                        affinity.entry(person.clone()).or_insert(32);
                    }
                }
                for kind in [3, 10000] {
                    if let Some(list) = self.store.replaceable(target, kind) {
                        held.insert(list.id.clone());
                    }
                }
            }
        }
        if let Some(metadata) = metadata {
            visible.retain(|author| metadata.contains(author));
        }
        for person in &visible {
            affinity.insert(person.clone(), 64);
        }
        Inputs {
            own,
            held,
            visible,
            affinity,
        }
    }

    /// Optimization hints and verified dependencies for the ordinary cache transaction.
    /// Hints contain only resident replaceable authors; absent follow-graph members
    /// allocate no hint entries. The replaceable store and visible views bound them.
    pub fn cache_metadata_observation(&self, now_ms: u64) -> (MetadataAccess, Vec<Record>) {
        let retained = self.store.metadata_authors();
        let input = self.retention_inputs_for(Some(&retained));
        let mut access = MetadataAccess {
            minute: now_ms / 60_000,
            authors: input.affinity,
            pinned: BTreeSet::new(),
        };
        for owner in &input.own {
            if retained.contains(owner) {
                access.authors.insert(owner.clone(), 64);
            }
            for author in self
                .store
                .follow_keys(owner)
                .unwrap_or_default()
                .iter()
                .take(6000)
            {
                if retained.contains(author) {
                    access.authors.entry(author.clone()).or_insert(32);
                }
            }
            for kind in [0, 3, 10000, 10001, 10002, 10030, 10063] {
                if let Some(event) = self.store.replaceable_lease(owner, kind) {
                    access.pinned.insert(event.id_hex());
                }
            }
        }
        let mut rows = BTreeMap::new();
        for author in input.visible {
            if let Some(event) = self.store.replaceable(&author, 0)
                && let Ok(row) = Record::verified(&event)
            {
                rows.insert(row.id.clone(), row);
            }
        }
        // Ordinary held notes need no checkpoint body; inspect their compact kind first.
        for id in input.held {
            if let Some(event) = self.store.lease(&id)
                && matches!(event.kind, 3 | 10000 | 10001)
            {
                access.pinned.insert(id.clone());
                if let Ok(row) = Record::verified(&event.materialize()) {
                    rows.insert(id, row);
                }
            }
        }
        (access, rows.into_values().collect())
    }
}

#[cfg(test)]
#[path = "cache_retention_test.rs"]
mod tests;
