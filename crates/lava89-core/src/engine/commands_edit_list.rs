//! Merge-safe edits of a replaceable list before it is signed.
use super::*;
impl Engine {
    pub(super) fn edit_list(
        &self,
        e: &mut UnsignedNostrEvent,
        key: &str,
        target: String,
        value: bool,
    ) -> Result<(), &'static str> {
        // Cache absence needs successful, untruncated relay lookups as evidence.
        let previous = self.store.replaceable(&e.pubkey, e.kind);
        if previous.is_none() && !self.network.list_loaded(&self.store, &e.pubkey, e.kind) {
            return Err("list-not-loaded");
        }
        if let Some(previous) = previous {
            if !value
                && !previous.content.is_empty()
                && !(previous.kind == 3
                    && serde_json::from_str::<serde_json::Value>(&previous.content)
                        .is_ok_and(|v| v.is_object()))
                && !previous
                    .tags
                    .iter()
                    .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
            {
                return Err("private-list-edit-unsupported");
            }
            e.tags = previous.tags.clone();
            e.content = previous.content.clone();
            e.created_at = e.created_at.max(previous.created_at.saturating_add(1));
        }
        if matches!(e.kind, 3 | 10005)
            && value
            && e.tags
                .iter()
                .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
        {
            return Ok(());
        }
        e.tags
            .retain(|t| !(t.first().is_some_and(|s| s == key) && t.get(1) == Some(&target)));
        if value {
            e.tags.push(vec![key.into(), target]);
        }
        Ok(())
    }
}
