//! Group metadata and eligibility are shared by badges, window placement and card projection.
use super::{Query, note};
use crate::{
    engine::{Engine, query, rows},
    store::Event,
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
    members: Vec<Member>,
}

impl Group {
    pub(super) fn placement(&self) -> Value {
        json!({"kind":"notification","key":self.key,"at":self.at})
    }

    pub(super) fn note_id(&self) -> Option<&str> {
        self.members
            .first()
            .filter(|m| matches!(m.event.kind, 1 | 42))
            .map(|m| m.event.id.as_str())
    }

    pub(super) fn card(&self, e: &Engine, account: &str) -> Value {
        #[cfg(test)]
        e.notification_cards.set(e.notification_cards.get() + 1);
        let mut row = json!({"kind":"notification","key":self.key,"type":self.kind,"actors":[],"others":0,"at":self.at,"unread":self.unread});
        let mut actors = Vec::new();
        let mut acts = Vec::new();
        let mut others = 0;
        for member in &self.members {
            if actors
                .iter()
                .any(|actor: &Value| actor["pubkey"] == member.actor)
            {
                continue;
            }
            if actors.len() == 8 {
                others += 1;
                continue;
            }
            actors.push(note::author(&rows::author_for(
                &e.store,
                &member.actor,
                Some(account),
            )));
            if let Some(act) = super::acts::act_ref(&e.store, &member.event, Some(account)) {
                acts.push(act);
            }
        }
        row["actors"] = json!(actors);
        row["others"] = json!(others);
        if !acts.is_empty() {
            row["acts"] = json!(acts);
        }
        let event = &self.members[0].event;
        if matches!(event.kind, 1 | 42) {
            row["note"] = note::note(
                &rows::row_with_lists(&e.store, event, Some(account), 0, &e.private_lists),
                &e.store,
                Some(account),
            );
        }
        if event.kind == 7 {
            row["emoji"] = super::emoji::reaction(&e.store, event);
        }
        if event.kind == 9735
            && let Some(zap) = e.zaps.receipts.get(&e.store, &event.id)
        {
            row["sats"] = json!(zap.amount_msat / 1000);
            row["zapReceipt"] = json!(crate::engine::zaps::ReceiptRow::from(zap));
            row["actors"] = match &zap.payer {
                crate::engine::zaps::Sender::Public { pubkey } => {
                    json!([note::author(&rows::author_for(
                        &e.store,
                        pubkey,
                        Some(account)
                    ))])
                }
                _ => json!([]),
            };
            if let Some(comment) = zap.comment(&e.store) {
                row["comment"] = json!(comment);
            }
        }
        if crate::engine::acts::is_act(event.kind)
            && let Some(id) = crate::engine::acts::target(event)
        {
            row["sourceId"] = json!(id);
            super::acts::target(&mut row, e, &id, Some(account));
        }
        if matches!(event.kind, 1 | 42) {
            row["source"] = row["note"].clone();
            if let Some((id, kind)) = super::activity_rows::reference(event) {
                row["reference"] = json!({"id":id,"kind":kind,"state":"loading"});
            }
        }
        row
    }
}

/// One transient index bounded by the resident store; no author or body projection here.
/// The ordered vector preserves newest-first event order, including timestamp ties.
pub(super) fn index(q: &Query, e: &Engine, horizon: Option<u64>) -> Vec<Group> {
    group_index(q, e, horizon, true)
}

fn group_index(q: &Query, e: &Engine, horizon: Option<u64>, retain_members: bool) -> Vec<Group> {
    let Some(account) = q.account.as_deref() else {
        return vec![];
    };
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let seen = e.seen.get(account).copied().unwrap_or(0);
    let aliases = super::notification_read::aliases(e, account);
    let mut groups: Vec<Group> = vec![];
    let mut keys: HashMap<String, usize> = HashMap::new();
    let bounded = crate::engine::even_history::bounded_query(&converted, horizon);
    for event in query::events(&e.store, &bounded) {
        let Some(subject) = super::notification_subject::subject(e, &converted, &event, account)
        else {
            continue;
        };
        let parent = p::reply_parent(&event);
        let kind = match event.kind {
            6 | 16 => "repost",
            7 => "reaction",
            9735 => "zap",
            _ => {
                if parent
                    .as_deref()
                    .and_then(|id| e.store.get(id))
                    .is_some_and(|v| v.pubkey == account)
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
        let target = crate::engine::acts::target(&event);
        let group = if matches!(kind, "reaction" | "repost") {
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
        let unread = at > seen
            || (at == seen
                && e.notification_ties
                    .get(account)
                    .is_some_and(|ids| !ids.contains(&event.id)));
        let unread = super::notification_read::unread(e, account, &event, &aliases, unread);
        let member = retain_members.then(|| Member {
            event: event.clone(),
            actor: subject.pubkey.clone(),
        });
        if let Some(&i) = keys.get(&group) {
            groups[i].unread |= unread;
            groups[i].members.extend(member);
        } else {
            keys.insert(group.clone(), groups.len());
            groups.push(Group {
                key: group,
                kind,
                at,
                unread,
                members: member.into_iter().collect(),
            });
        }
    }
    groups
}

impl super::Session {
    pub(super) fn notification_rows(
        &self,
        sub: &str,
        e: &Engine,
        q: &Query,
        horizon: Option<u64>,
        windowed: bool,
    ) -> Vec<Value> {
        let groups = index(q, e, horizon);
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
    group_index(q, e, None, false)
        .iter()
        .filter(|g| g.unread)
        .count()
}

#[cfg(test)]
#[path = "notification_summary_test.rs"]
mod tests;
