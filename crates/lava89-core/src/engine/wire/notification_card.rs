//! Only selected groups materialize cards.
use super::{Engine, Group, Member, Value, json};
use crate::engine::{
    rows,
    wire::{self, note},
};
use std::collections::BTreeSet;

impl Group {
    pub(in crate::engine::wire) fn card(&self, e: &Engine, account: &str) -> Value {
        #[cfg(test)]
        e.notification_cards.set(e.notification_cards.get() + 1);
        let mut row = json!({"kind":"notification","key":self.key,"type":self.kind,"actors":[],"others":0,"at":self.at,"unread":self.unread});
        let mut actors = Vec::new();
        let mut acts = Vec::new();
        // People, not acts: someone who reacted twice is one person past the eighth too.
        let mut others = BTreeSet::new();
        let mention = self.mention.as_ref().map(|raw| {
            let event = raw.materialize();
            Member {
                actor: event.pubkey.clone(),
                event,
            }
        });
        let members = mention
            .as_ref()
            .map_or(self.members.as_slice(), std::slice::from_ref);
        for member in members {
            if actors
                .iter()
                .any(|actor: &Value| actor["pubkey"] == member.actor)
            {
                continue;
            }
            if actors.len() == 8 {
                others.insert(member.actor.as_str());
                continue;
            }
            actors.push(note::author(&rows::author_for(
                &e.store,
                &member.actor,
                Some(account),
            )));
            if let Some(act) = wire::acts::any_ref(e, &member.event, Some(account)) {
                acts.push(act);
            }
        }
        row["actors"] = json!(actors);
        row["others"] = json!(others.len());
        if !acts.is_empty() {
            row["acts"] = json!(acts);
        }
        let event = &members[0].event;
        if matches!(event.kind, 1 | 42 | 1111) {
            row["note"] = note::note(
                &rows::row_with_lists(&e.store, event, Some(account), 0, &e.private_lists),
                &e.store,
                Some(account),
            );
        }
        if event.kind == 7 {
            row["emoji"] = wire::emoji::reaction(&e.store, event);
        }
        if event.kind == 9735
            && let Some(shown) = e.zaps.receipts.shown(&e.store, &event.id)
        {
            let zap = shown.receipt;
            row["sats"] = json!(zap.amount_msat / 1000);
            let mut receipt = crate::engine::zaps::ReceiptRow::from(zap);
            if !shown.verified {
                receipt.verification = crate::engine::zaps::Verification::Unverified;
            }
            row["zapReceipt"] = json!(receipt);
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
        let target = if event.kind == 9735 {
            let zap = e.zaps.receipts.shown(&e.store, &event.id);
            zap.and_then(|zap| zap.receipt.target.reference(&e.store))
        } else {
            crate::engine::acts::target(event)
        };
        if crate::engine::acts::is_act(event.kind)
            && let Some(id) = target
        {
            row["sourceId"] = json!(id);
            wire::acts::target(&mut row, e, &id, Some(account));
        }
        if matches!(event.kind, 1 | 42 | 1111) {
            row["source"] = row["note"].clone();
            let reference = if event.kind == 1111 {
                super::answered(e, event).map(|id| (id, "reply"))
            } else {
                wire::activity_rows::reference(event)
            };
            if let Some((id, kind)) = reference {
                row["reference"] = json!({"id":id,"kind":kind,"state":"loading"});
            }
        }
        row
    }
}
