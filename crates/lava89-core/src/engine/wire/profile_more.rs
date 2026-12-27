//! Project public profile details into finished, typed rows.
use super::{Query, note};
use crate::{
    engine::{
        Engine, profile_more, rows,
        zaps::{Sender, Target},
    },
    napplet::Manifest,
};
use serde_json::{Value, json};
use std::collections::HashSet;

pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let Some(owner) = converted.target.as_deref() else {
        return vec![];
    };
    match profile_more::mode(&converted) {
        Some("relays") => e.store.relay_list(owner).unwrap_or_default().into_iter().take(profile_more::LIMIT)
            .filter_map(|(url, read, write)| {
                let url = crate::engine::settings::strict_relay(&url)?;
                Some(json!({"kind":"profile-detail","key":format!("relay:{url}"),"type":"relay","url":url,"read":read,"write":write}))
            }).collect(),
        Some("zaps" | "zaps-sent") => {
            let sent = converted.filters.show.as_deref() == Some("zaps-sent");
            profile_more::events(&e.store, &converted).unwrap_or_default().into_iter()
                .filter_map(|raw| {
                    let receipt = e.zaps.receipts.get(&e.store, &raw.id)?;
                    let sender = match &receipt.payer {
                        Sender::Public { pubkey } => Some(pubkey.as_str()),
                        _ => None,
                    };
                    if (sent && sender != Some(owner)) || (!sent && receipt.recipient != owner) { return None; }
                    let actor = if sent { Some(receipt.recipient.as_str()) } else { sender };
                    let mut row = json!({"kind":"profile-detail","key":receipt.id,"type":"zap","amountMsat":receipt.amount_msat.to_string(),"at":receipt.created_at.saturating_mul(1000)});
                    if let Some(act) = super::acts::zap_ref(&e.store, receipt, q.account.as_deref()) {
                        row["act"] = act;
                    }
                    if let Some(actor) = actor {
                        row["actor"] = note::author(&rows::author_for(&e.store, actor, q.account.as_deref()));
                    } else {
                        row["anonymous"] = json!(if matches!(receipt.payer, Sender::Private) { "private" } else { "anonymous" });
                    }
                    if let Target::Event { id } = &receipt.target
                        && let Some(event) = e.store.get(id)
                        && matches!(event.kind, 1 | 42 | 1111 | 30023)
                        && !lava89_protocol::has_content_warning(&event)
                        && crate::engine::visibility::reason(&e.store, &converted, &event, &e.private_lists).is_none()
                    {
                        row["snippet"] = json!(event.content.lines().next().unwrap_or_default().chars().take(180).collect::<String>());
                        row["noteId"] = json!(id);
                    }
                    Some(row)
                }).collect()
        }
        Some("napplets") => {
            let mut seen = HashSet::new();
            let published = profile_more::events(&e.store, &converted).unwrap_or_default();
            published.into_iter().map(|event| (event, false))
                .chain(profile_more::saved(&e.store, owner).into_iter().map(|event| (event, true)))
                .filter_map(|(event, saved)| {
                    let mut manifest = Manifest::from_verified(&event).ok()?;
                    if !seen.insert(manifest.reference.clone()) { return None; }
                    let relays = super::deep_links::seen_relays(&event.id, &e.store);
                    if !relays.is_empty() {
                        manifest.share_reference = super::generic_face::copy_reference(&event, Some(relays)).map(|(_, reference)| reference);
                    }
                    Some(json!({"kind":"profile-detail","key":event.id,"type":"napplet","manifest":manifest,"saved":saved}))
                }).collect()
        }
        _ => vec![],
    }
}
