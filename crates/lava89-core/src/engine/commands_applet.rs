//! Events an applet asks to publish, checked before they are signed.
use super::*;
use crate::engine::custom_feed::applet;
use std::collections::HashSet;

impl Engine {
    /// Fills in the kind; answers the list this event replaces, for the check
    /// made again when the signature returns.
    pub(super) fn applet_event(
        &self,
        e: &mut UnsignedNostrEvent,
        kind: &str,
    ) -> Result<Option<crate::store::Event>, &'static str> {
        e.kind = kind.parse().map_err(|_| "unsupported-publication")?;
        if !applet::publishable(e.kind) || e.tags.iter().any(|tag| tag.is_empty() || tag.len() > 32)
        {
            return Err("unsupported-publication");
        }
        if e.kind == 3 {
            return self.applet_follow_list(e);
        }
        Ok(None)
    }

    /// A whole follow list made by an applet. It may add people; one that
    /// leaves out anybody followed now is refused, since the applet may have
    /// read an old or empty copy. Taking people off is the reader's own act.
    fn applet_follow_list(
        &self,
        e: &mut UnsignedNostrEvent,
    ) -> Result<Option<crate::store::Event>, &'static str> {
        let base = self.store.replaceable(&e.pubkey, 3);
        if base.is_none() && !self.network.list_loaded(&self.store, &e.pubkey, 3) {
            return Err("list-not-loaded");
        }
        let kept: HashSet<_> = e
            .tags
            .iter()
            .filter(|t| t[0] == "p")
            .map(|t| t.get(1))
            .collect();
        if let Some(base) = &base {
            if base
                .tags
                .iter()
                .any(|t| t.first().is_some_and(|k| k == "p") && !kept.contains(&t.get(1)))
            {
                return Err("follow-list-smaller");
            }
            e.created_at = e.created_at.max(base.created_at.saturating_add(1));
        }
        Ok(base)
    }
}
