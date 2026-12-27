//! Group metadata and eligibility are shared by badges, window placement and card projection.
use super::{Query, notification_read};
use crate::{
    engine::{Engine, query},
    store::{Event, compact::Lease},
};
use lava89_protocol as p;
use serde_json::{Value, json};
use std::collections::HashMap;

struct Member {
    event: Event,
    actor: String,
}

pub(super) struct Group {
    pub key: String,
    kind: &'static str,
    at: u64,
    unread: bool,
    // A plain mention has a single actor and no group siblings. Decode it only for a card.
    mention: Option<Lease>,
    members: Vec<Member>,
}

impl Group {
    pub(super) fn placement(&self) -> Value {
        json!({"kind":"notification","key":self.key,"at":self.at})
    }

    pub(super) fn note_id(&self) -> Option<&str> {
        if self.mention.is_some() {
            return Some(&self.key);
        }
        self.members
            .first()
            .filter(|m| matches!(m.event.kind, 1 | 42 | 1111))
            .map(|m| m.event.id.as_str())
    }
}
#[path = "notification_card.rs"]
mod card;

/// One transient index bounded by the resident store; no author or body projection here.
/// The ordered vector preserves newest-first event order, including timestamp ties.
pub(super) fn index(q: &Query, e: &Engine, horizon: Option<u64>) -> Vec<Group> {
    group_index(q, e, horizon, true, None)
}

fn group_index(
    q: &Query,
    e: &Engine,
    horizon: Option<u64>,
    retain_members: bool,
    head: Option<usize>,
) -> Vec<Group> {
    let Some(account) = q.account.as_deref() else {
        return vec![];
    };
    let Some(converted) = q.convert() else {
        return vec![];
    };
    if converted.source != crate::engine::protocol::Source::Notifications {
        return vec![];
    }
    let aliases = notification_read::aliases(e, account);
    let mut groups: Vec<Group> = vec![];
    let mut keys: HashMap<String, usize> = HashMap::new();
    let bounded = crate::engine::even_history::bounded_query(&converted, horizon);
    let f = query::local_filter(&e.store, &bounded);
    let coarse = query::store_query(&f, e.store.len());
    let reader = super::notification_subject::Reader::new(e, account);
    let plain = reader.plain_id(&bounded);
    // The p-tag index is unique and newest first, including ID ties. Notifications
    // never collapse reposts, so a second sort and shown-ID set are redundant.
    for raw in e.store.feed_leases_since(&coarse, f.since) {
        // Older events cannot move a group. Only reactions and reposts can
        // still add actors or unread evidence to a card already in the head.
        let full = head.is_some_and(|end| groups.len() >= end);
        if full && (!retain_members || keys.is_empty()) {
            break;
        }
        if full && !matches!(raw.kind, 6 | 16 | 7) {
            continue;
        }
        #[cfg(test)]
        e.notification_candidates
            .set(e.notification_candidates.get() + 1);
        if let Some(recipient) = &plain
            && raw.kind == 1
            && !raw
                .tags
                .iter()
                .any(|tag| tag.first().is_some_and(|key| key.matches("e")))
        {
            if raw.pubkey() != recipient {
                let key = raw.id_hex();
                let at = raw.order.0.saturating_mul(1000);
                groups.push(Group {
                    unread: notification_read::after_mark_at(e, account, at, &key),
                    key,
                    kind: "mention",
                    at,
                    mention: retain_members.then(|| raw.clone()),
                    members: vec![],
                });
            }
            continue;
        }
        let event = raw.materialize();
        if !query::accepts(&e.store, &bounded, &event, &f, &f.authors) {
            continue;
        }
        let Some(subject) = reader.subject(&event) else {
            continue;
        };
        let kind = match event.kind {
            6 | 16 => "repost",
            7 => "reaction",
            9735 => "zap",
            _ => {
                if answered(e, &event)
                    .and_then(|id| e.store.get(&id))
                    .is_some_and(|v| crate::engine::acts::belongs(&v, account))
                {
                    "reply"
                } else {
                    "mention"
                }
            }
        };
        if q.types
            .as_ref()
            .is_some_and(|types| !types.iter().any(|t| t == kind))
        {
            continue;
        }
        let grouped = matches!(kind, "reaction" | "repost");
        let group = if grouped {
            let target = crate::engine::acts::target(&event);
            format!(
                "notification:{kind}:{}:{}",
                target.as_deref().unwrap_or(""),
                if kind == "reaction" {
                    crate::reactions::label(&event.content)
                } else {
                    ""
                }
            )
        } else {
            event.id.clone()
        };
        let at = event.created_at.saturating_mul(1000);
        let unread = notification_read::after_mark_at(e, account, at, &event.id);
        let unread = notification_read::unread(e, account, &event, &aliases, unread);
        let actor = retain_members.then(|| subject.pubkey.clone());
        let member = actor.map(|actor| Member { event, actor });
        if grouped {
            if let Some(&i) = keys.get(&group) {
                groups[i].unread |= unread;
                groups[i].members.extend(member);
                continue;
            }
            if full {
                continue;
            }
            keys.insert(group.clone(), groups.len());
        }
        groups.push(Group {
            key: group,
            kind,
            at,
            unread,
            mention: None,
            members: member.into_iter().collect(),
        });
    }
    groups
}

/// What a note or a comment answers directly.
pub(super) fn answered(e: &Engine, event: &p::NostrEvent) -> Option<String> {
    if event.kind == 1111 {
        return crate::engine::thread::parent(&e.store, event);
    }
    p::reply_parent(event)
}

impl super::Session {
    // An anchor or retained tail needs the position of a key in the complete order.
    fn notification_head(&self, sub: &str, e: &Engine) -> Option<usize> {
        if self.head_tails.contains_key(sub) || self.windows.get(sub).is_some_and(|w| w.0.is_some())
        {
            return None;
        }
        Some(self.source_range(sub, e, &[]).1)
    }

    pub(super) fn notification_head_edges(&self, sub: &str, e: &Engine) -> Option<(bool, bool)> {
        let q = self
            .queries
            .get(sub)
            .filter(|q| q.source == "notifications")?;
        let end = self.notification_head(sub, e)?;
        let groups = group_index(
            q,
            e,
            self.history_horizon(sub, e),
            false,
            Some(end.saturating_add(1)),
        );
        Some((true, groups.len() <= end))
    }

    pub(super) fn notification_rows(
        &self,
        sub: &str,
        e: &Engine,
        q: &Query,
        horizon: Option<u64>,
        windowed: bool,
    ) -> Vec<Value> {
        let head = windowed.then(|| self.notification_head(sub, e)).flatten();
        let groups = group_index(q, e, horizon, windowed, head);
        let placements: Vec<_> = groups.iter().map(Group::placement).collect();
        if !windowed {
            return placements;
        }
        let (start, end) = self.source_range(sub, e, &placements);
        let end = end.min(groups.len());
        let mut rows: Vec<_> = groups[start.min(end)..end]
            .iter()
            .map(|g| g.card(e, q.account.as_deref().unwrap_or("")))
            .collect();
        super::sources_place::settle_rows(&mut rows, q, e, horizon, &Default::default());
        rows
    }
}

pub(super) fn unread(q: &Query, e: &Engine) -> usize {
    group_index(q, e, None, false, None)
        .iter()
        .filter(|g| g.unread)
        .count()
}

#[cfg(test)]
#[path = "notification_summary_test.rs"]
mod tests;
