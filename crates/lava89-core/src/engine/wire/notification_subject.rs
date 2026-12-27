//! One authorization/mute decision feeds rows, badges and read-watermark ties.
use crate::engine::{Engine, protocol::Query, query_hidden::ReaderMutes, zaps::Sender};
use lava89_protocol::NostrEvent;
use std::{borrow::Cow, cell::OnceCell};

/// A notification scan borrows one immutable engine and one recipient. Never
/// keep its projected mutes between scans, including after edits or a cancel.
pub(super) struct Reader<'a> {
    engine: &'a Engine,
    account: &'a str,
    mutes: OnceCell<ReaderMutes>,
}

impl<'a> Reader<'a> {
    pub(super) fn new(engine: &'a Engine, account: &'a str) -> Self {
        Self {
            engine,
            account,
            mutes: OnceCell::new(),
        }
    }

    fn mutes(&self) -> &ReaderMutes {
        self.mutes.get_or_init(|| {
            ReaderMutes::new(&self.engine.store, self.account, &self.engine.private_lists)
        })
    }

    pub(super) fn subject<'e>(&self, raw: &'e NostrEvent) -> Option<Cow<'e, NostrEvent>> {
        let (engine, account) = (self.engine, self.account);
        if crate::engine::acts::is_act(raw.kind)
            && crate::engine::acts::target(raw)
                .and_then(|id| engine.store.get(&id))
                .is_some_and(|target| {
                    crate::engine::acts::is_act(target.kind)
                        && !crate::engine::acts::belongs(&target, account)
                })
        {
            return None;
        }
        let event = if raw.kind == 9735 {
            let shown = engine.zaps.receipts.shown(&engine.store, &raw.id)?;
            let description = lava89_nips::event::unique(&raw.tags, "description").ok()??;
            let request = lava89_protocol::parse_nostr_event_json(description, None).ok()?;
            if !matches!(shown.receipt.payer, Sender::Public { .. }) && request.pubkey == account {
                return None;
            }
            Cow::Owned(request)
        } else {
            Cow::Borrowed(raw)
        };
        if event.pubkey == account || self.mutes().reason(&event).is_some() {
            return None;
        }
        Some(event)
    }

    /// The p-tag index proves recipient, kind and date. Plain notes without
    /// e tags cannot be replies. All other predicates and every public, private
    /// or pending mute require the ordinary decoded path.
    pub(super) fn plain_id(&self, q: &Query) -> Option<crate::store::compact::Id> {
        let dates = crate::engine::protocol::Filters {
            since: q.filters.since,
            until: q.filters.until,
            ..Default::default()
        };
        if q.filters != dates || !crate::kinds::policy(1).openable {
            return None;
        }
        if !self.mutes().is_empty() {
            return None;
        }
        crate::store::compact::decode_id(self.account)
    }
}
