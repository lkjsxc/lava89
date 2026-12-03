use super::*;
impl Nutzaps {
    pub fn rows(&self, store: &Store, target: &Target) -> Vec<ReceiptRow> {
        self.valid_rows(store, target)
            .into_iter()
            .map(|row| {
                let mut row = row.clone();
                if let super::super::Sender::Public { pubkey } = &row.sender {
                    row.author = Some(super::super::public_author(store, pubkey));
                }
                row.comment = store
                    .get(&row.id)
                    .filter(|raw| !raw.content.is_empty())
                    .map(|raw| raw.content.chars().take(4096).collect());
                row
            })
            .collect()
    }
    pub(in crate::engine::zaps) fn valid_rows<'a>(
        &'a self,
        store: &Store,
        target: &Target,
    ) -> Vec<&'a ReceiptRow> {
        let Target::Event { id } = target else {
            return vec![];
        };
        let Some(note) = store.get(id) else {
            return vec![];
        };
        let Some(policy) = store.replaceable(&note.pubkey, 10019) else {
            return vec![];
        };
        let mut candidates: Vec<_> = self
            .index
            .get(id)
            .into_iter()
            .flatten()
            .filter_map(|id| self.entries.get(id))
            .filter(|e| e.policy == policy.id)
            .filter_map(|e| match &e.verdict {
                Verdict::Valid(row, identities) if store.get(&row.id).is_some() => {
                    Some((row.as_ref(), identities))
                }
                _ => None,
            })
            .collect();
        // Replayed proofs must not inflate this note. Prefer the oldest event.
        candidates
            .sort_unstable_by(|(a, _), (b, _)| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        let mut seen = BTreeSet::new();
        candidates
            .into_iter()
            .filter_map(|(row, ids)| {
                if ids
                    .iter()
                    .any(|id| seen.contains(&(&row.provider_endpoint, id)))
                {
                    return None;
                }
                seen.extend(ids.iter().map(|id| (&row.provider_endpoint, id)));
                Some(row)
            })
            .collect()
    }
}
