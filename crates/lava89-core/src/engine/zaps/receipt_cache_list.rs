use super::super::{Failure, Providers, ReceiptCursor, ReceiptPage, ReceiptRow, Result, Target};
use super::Receipts;
use crate::store::Store;

impl Receipts {
    pub fn page(
        &self,
        store: &Store,
        providers: &Providers,
        target: &Target,
        before: Option<&ReceiptCursor>,
        limit: usize,
        now: u64,
    ) -> Result<ReceiptPage> {
        self.page_for(store, providers, target, before, limit, now, &[])
    }

    #[allow(clippy::too_many_arguments)]
    pub(in crate::engine::zaps) fn page_for(
        &self,
        store: &Store,
        providers: &Providers,
        target: &Target,
        before: Option<&ReceiptCursor>,
        limit: usize,
        now: u64,
        payment_hashes: &[String],
    ) -> Result<ReceiptPage> {
        if !(1..=super::super::receipt_list::MAX_ROWS).contains(&limit)
            || before.is_some_and(|c| {
                c.at > super::super::MAX_MSAT || lava89_nips::unhex::<32>(&c.id).is_err()
            })
        {
            return Err(Failure::Rejected);
        }
        let mut matching = Vec::new();
        let mut rows: Vec<_> = self
            .index
            .get(target)
            .into_iter()
            .flat_map(|i| &i.ids)
            .filter_map(|id| self.get(store, id))
            .filter(|v| &v.target == target)
            .filter(|v| {
                if matching.len() < super::super::MAX_RECIPIENTS
                    && payment_hashes.contains(&v.payment_hash)
                {
                    matching.push(ReceiptRow::for_list(v, store));
                }
                before.is_none_or(|c| (v.created_at, v.id.as_str()) < (c.at, c.id.as_str()))
            })
            .map(|v| ReceiptRow::for_list(v, store))
            .chain(self.nutzaps.rows(store, target).into_iter().filter(|v| {
                before.is_none_or(|c| (v.created_at, v.id.as_str()) < (c.at, c.id.as_str()))
            }))
            .collect();
        rows.sort_unstable_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
        let more = rows.len() > limit;
        rows.truncate(limit);
        let cursor = if more {
            rows.last().map(|v| ReceiptCursor {
                at: v.created_at,
                id: v.id.clone(),
            })
        } else {
            None
        };
        Ok(ReceiptPage {
            target: target.clone(),
            rows,
            total: self.total(store, providers, target, now),
            cursor,
            more,
            matching,
        })
    }
}
