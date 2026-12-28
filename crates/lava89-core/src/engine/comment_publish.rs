//! What an answer to an event is tagged with. A note is answered as NIP-10 says, and so is a zap: NIP-22 asks for a
//! comment (kind 1111) there, which few clients show (owner Post 434153). Only a comment is answered by a comment.
use super::{Engine, wire::deep_links::seen_relays, zaps::Sender};
use crate::kinds::policy;
use lava89_protocol::{NostrEvent, NostrTag, UnsignedNostrEvent};

fn tag(name: &str, values: &[&str]) -> NostrTag {
    std::iter::once(name)
        .chain(values.iter().copied())
        .map(str::to_owned)
        .collect()
}

impl Engine {
    /// Who an event speaks for. A receipt is signed by a wallet server that reads nothing: its words, and so the
    /// answer to them, belong to the zapper. An unconfirmed or unnamed zap speaks for nobody.
    fn speaker(&self, event: &NostrEvent) -> Result<String, &'static str> {
        if event.kind != 9735 {
            return Ok(event.pubkey.clone());
        }
        match self
            .zaps
            .receipts
            .get(&self.store, &event.id)
            .map(|r| &r.payer)
        {
            Some(Sender::Public { pubkey }) => Ok(pubkey.clone()),
            _ => Err("target-unavailable"),
        }
    }

    pub(super) fn reply_to(
        &self,
        parent: &NostrEvent,
        e: &mut UnsignedNostrEvent,
    ) -> Result<(), &'static str> {
        if let Some(id) = lava89_protocol::channel_id(parent) {
            e.kind = 42;
            e.tags.extend(self.channel_tags(&id, Some(parent))?);
        } else if parent.kind == 1111 {
            e.kind = 1111;
            let mut tags = root_scope(parent)?;
            tags.push(tag(
                "e",
                &[&parent.id, &self.hint(&parent.id), &parent.pubkey],
            ));
            tags.push(tag("k", &["1111"]));
            tags.push(tag("p", &[&parent.pubkey]));
            e.tags.splice(0..0, tags);
        } else if parent.kind == 9735 {
            let tags = self.zap_reply_tags(parent, &e.pubkey)?;
            e.tags.extend(tags);
        } else {
            e.tags.extend(lava89_protocol::reply_tags(parent));
        }
        Ok(())
    }

    /// NIP-25 tags. A reaction to a zap tells the zapper, not the wallet server.
    pub(super) fn reaction_to(&self, target: &NostrEvent) -> Result<Vec<NostrTag>, &'static str> {
        let mut tags = lava89_protocol::reaction_tags(target, None);
        if target.kind == 9735 {
            let speaker = self.speaker(target)?;
            for tag in tags.iter_mut().filter(|tag| tag[0] == "p") {
                tag[1].clone_from(&speaker);
            }
        }
        Ok(tags)
    }

    fn hint(&self, id: &str) -> String {
        seen_relays(id, &self.store)
            .into_iter()
            .next()
            .unwrap_or_default()
    }

    /// A reply to the receipt, in the conversation of the zapped event. That event is named between the two without a
    /// mark, so that who opens it finds the answer. A zap of a person starts a conversation of its own.
    fn zap_reply_tags(
        &self,
        receipt: &NostrEvent,
        author: &str,
    ) -> Result<Vec<NostrTag>, &'static str> {
        let zapper = self.speaker(receipt)?;
        let zapped = self
            .zaps
            .receipts
            .get(&self.store, &receipt.id)
            .and_then(|r| r.target.reference(&self.store))
            .filter(|id| lava89_protocol::is_event_id(id));
        let Some(zapped) = zapped else {
            return Ok(vec![
                tag("e", &[&receipt.id, &self.hint(&receipt.id), "root"]),
                tag("p", &[&zapper]),
            ]);
        };
        let held = self.store.get(&zapped);
        let root = held
            .as_ref()
            .filter(|event| policy(event.kind).thread_root)
            .and_then(|event| lava89_protocol::reply_root(event))
            .unwrap_or_else(|| zapped.clone());
        let mut tags = vec![tag("e", &[&root, &self.hint(&root), "root"])];
        if root != zapped {
            tags.push(tag("e", &[&zapped, &self.hint(&zapped)]));
        }
        tags.push(tag("e", &[&receipt.id, &self.hint(&receipt.id), "reply"]));
        tags.push(tag("p", &[&zapper]));
        if let Some(event) = held.filter(|event| event.pubkey != zapper && event.pubkey != author) {
            tags.push(tag("p", &[&event.pubkey]));
        }
        Ok(tags)
    }
}

/// The conversation a comment is in, as it names it.
fn root_scope(comment: &NostrEvent) -> Result<Vec<NostrTag>, &'static str> {
    let tags: Vec<_> = comment
        .tags
        .iter()
        .filter(|t| t.len() > 1 && matches!(t[0].as_str(), "E" | "A" | "I" | "K" | "P"))
        .take(8)
        .cloned()
        .collect();
    let has = |names: &[&str]| tags.iter().any(|t| names.contains(&t[0].as_str()));
    (has(&["E", "A", "I"]) && has(&["K"]))
        .then_some(tags)
        .ok_or("target-unavailable")
}
