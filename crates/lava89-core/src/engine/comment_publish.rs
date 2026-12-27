//! What an answer to an event is tagged with. A note is answered as NIP-10 says. A zap or a comment is answered by a
//! NIP-22 comment, since a kind 1 reply must not answer any other kind.
use super::{
    Engine,
    wire::deep_links::seen_relays,
    zaps::{Sender, Target},
};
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
        } else if matches!(parent.kind, 1111 | 9735) {
            e.kind = 1111;
            let speaker = self.speaker(parent)?;
            let mut tags = self.scope(parent, &speaker)?;
            tags.push(tag(
                "e",
                &[&parent.id, &self.hint(&parent.id), &parent.pubkey],
            ));
            tags.push(tag("k", &[&parent.kind.to_string()]));
            tags.push(tag("p", &[&speaker]));
            e.tags.splice(0..0, tags);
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

    /// The root scope: the conversation a comment is in, a zapped event for its zaps, else the event itself.
    fn scope(&self, event: &NostrEvent, speaker: &str) -> Result<Vec<NostrTag>, &'static str> {
        if event.kind == 1111 {
            let tags: Vec<_> = event
                .tags
                .iter()
                .filter(|t| t.len() > 1 && matches!(t[0].as_str(), "E" | "A" | "I" | "K" | "P"))
                .take(8)
                .cloned()
                .collect();
            let has = |names: &[&str]| tags.iter().any(|t| names.contains(&t[0].as_str()));
            return (has(&["E", "A", "I"]) && has(&["K"]))
                .then_some(tags)
                .ok_or("target-unavailable");
        }
        if event.kind == 9735
            && let Some(Target::Event { id }) = self
                .zaps
                .receipts
                .get(&self.store, &event.id)
                .map(|r| &r.target)
            && let Some(zapped) = self.store.get(id).filter(|zapped| zapped.kind != 9735)
        {
            return self.scope(&zapped, &zapped.pubkey);
        }
        let hint = self.hint(&event.id);
        let root = match crate::comments::address(event) {
            Some(address) => tag("A", &[&address, &hint]),
            None => tag("E", &[&event.id, &hint, &event.pubkey]),
        };
        Ok(vec![
            root,
            tag("K", &[&event.kind.to_string()]),
            tag("P", &[speaker]),
        ])
    }
}
