use super::people::{person, profile};
use super::sources_place::{self, Placed};
use super::*;
use crate::engine::{Engine, query};
use serde_json::{Value, json};
impl Session {
    pub(super) fn source_rows(&self, sub: &str, e: &Engine) -> Vec<Value> {
        self.project_source(sub, e, true)
    }
    pub(super) fn notification_before(
        &self,
        sub: &str,
        e: &Engine,
        anchor: Option<&str>,
        before: usize,
    ) -> usize {
        let Some(anchor) = anchor else {
            return 0;
        };
        before.min(self.source_position(sub, e, &self.project_source(sub, e, false), anchor))
    }
    pub(super) fn project_source(&self, sub: &str, e: &Engine, windowed: bool) -> Vec<Value> {
        self.project_source_placed(sub, e, windowed).0
    }
    /// The rows, and when each collapsed repost took its place (sources_place.rs).
    pub(super) fn project_source_placed(
        &self,
        sub: &str,
        e: &Engine,
        windowed: bool,
    ) -> (Vec<Value>, Placed) {
        let mut placed = Placed::new();
        let Some(q) = self.queries.get(sub) else {
            return (vec![], placed);
        };
        let horizon = self.history_horizon(sub, e);
        if q.source == "notifications" {
            return (self.notification_rows(sub, e, q, horizon, windowed), placed);
        }
        let store = &e.store;
        let weights =
            crate::engine::weights::Weights::new(store, &e.private_lists, q.account.as_deref());
        let converted = q.convert();
        let target = converted
            .as_ref()
            .and_then(|q| q.target.as_deref())
            .or(q.account.as_deref())
            .unwrap_or("");
        let thread = (q.source == "thread").then(|| {
            super::thread::focus(store, target)
                .map_or_else(Default::default, |id| super::thread::positions(store, &id))
        });
        let mut out = match q.source.as_str() {
            "people" => super::people::people(e, q, &weights),
            "channels" => super::channels::list(e, q),
            "following" => store
                .follows(target)
                .unwrap_or_default()
                .iter()
                .map(|p| person(e, p, q.account.as_deref(), weights.person(p)))
                .collect(),
            "followers" => store
                .feed(&crate::store::Query {
                    kinds: vec![3],
                    mention: Some(target.into()),
                    limit: store.len(),
                    ..Default::default()
                })
                .iter()
                .map(|v| {
                    person(
                        e,
                        &v.pubkey,
                        q.account.as_deref(),
                        weights.person(&v.pubkey),
                    )
                })
                .collect(),
            "mutes" => q
                .account
                .as_deref()
                .map(|account| e.mute_rows(account))
                .unwrap_or_default(),
            "relays" => e.relay_rows(),
            "diagnostics" => {
                let facts = json!({"events":store.len(),"eventPayloadBytes":store.payload_bytes(),"cacheManagedBytes":store.managed_bytes(),"pendingPersistenceOverheadBytes":e.pending.overhead_bytes(),"verified":e.verified,"rejected":e.rejected,"dropped":e.dropped,"persistenceQueue":e.pending.len(),"timings":e.metrics,"nutzapRejected":e.zaps.receipts.nutzaps.debug(),"visibilityEvidence":e.visibility_diagnostics(),"relayStatistics":e.network.stats(),"protocol":PROTOCOL_VERSION});
                facts.as_object().map(|m|m.iter().map(|(k,v)|json!({"kind":"info","key":k,"label":k,"value":v.to_string()})).collect()).unwrap_or_default()
            }
            "media-servers" => q
                .account
                .as_deref()
                .map(|a| {
                    e.upload_servers(a)
                        .into_iter()
                        .map(|url| e.server_row(&url))
                        .collect()
                })
                .unwrap_or_default(),
            "emoji-sets" => converted
                .as_ref()
                .map(|q| super::emoji_list::catalog(e, q))
                .unwrap_or_default(),
            "emoji-list" => super::emoji_list::rows(e, q.account.as_deref()),
            "emoji" | "emoji-prefetch" => crate::engine::emoji::rows(store, q.account.as_deref())
                .into_iter()
                .map(super::emoji::entry)
                .collect(),
            "profile"
                if converted
                    .as_ref()
                    .is_some_and(crate::engine::acts::activity) =>
            {
                super::acts::profile(self, sub, q, e)
            }
            "profile" if converted.as_ref().is_some_and(query::profile_posts) => {
                let rows = converted
                    .as_ref()
                    .map_or_else(Vec::new, |q| super::profile_posts::rows(self, sub, e, q));
                sources_place::reposted(&rows, &mut placed);
                rows
            }
            "pins" => converted
                .as_ref()
                .map(|q| {
                    crate::engine::pins::events(store, q)
                        .iter()
                        .map(|event| {
                            let mut row = self.project_event(sub, e, q, event, None);
                            row["pinned"] = json!(true);
                            row
                        })
                        .collect()
                })
                .unwrap_or_default(),
            "bookmarks" => converted
                .as_ref()
                .map(|q| {
                    crate::engine::list_events::events(store, q, &e.private_lists)
                        .iter()
                        .filter(|event| crate::kinds::policy(event.kind).openable)
                        .map(|event| self.project_event(sub, e, q, event, None))
                        .collect()
                })
                .unwrap_or_default(),
            "list" => q
                .convert()
                .map(|converted| {
                    query::events(store, &converted)
                        .into_iter()
                        .next()
                        .map(|event| {
                            crate::engine::settings::list_tags_for(
                                &event,
                                &e.private_lists,
                                q.account.as_deref(),
                            )
                            .iter()
                            .filter(|t| t.first().is_some_and(|k| k == "p"))
                            .filter_map(|t| t.get(1))
                            .filter(|p| lava89_protocol::is_pubkey(p))
                            .map(|p| person(e, p, q.account.as_deref(), weights.person(p)))
                            .collect()
                        })
                        .unwrap_or_default()
                })
                .unwrap_or_default(),
            _ => converted
                .as_ref()
                .map(|converted| {
                    let bounded = crate::engine::even_history::bounded_query(converted, horizon);
                    let ordinary = sources_place::ordinary_ids(q, e);
                    query::events_with_placement(store, &bounded)
                        .into_iter()
                        .filter(|(event, _)| {
                            crate::kinds::policy(event.kind).openable
                                && ordinary.as_ref().is_none_or(|ids| ids.contains(&event.id))
                        })
                        .filter_map(|(event, at)| {
                            placed.insert(event.id.clone(), at.saturating_mul(1000));
                            let position = match &thread {
                                Some(positions) => Some(*positions.get(&event.id)?),
                                None => None,
                            };
                            // The query already selected the immediate repost target.
                            // Collapsing again would discard a repost-of-repost identity.
                            let shown = event;
                            let mut value = self.project_event(sub, e, converted, &shown, None);
                            if let Some((role, depth)) = position {
                                value["thread"] = json!({"role":role,"depth":depth});
                                // The answered note's id, also when it is not stored (the interface holds its room).
                                if let Some(parent) = crate::engine::thread::parent(store, &shown) {
                                    value["thread"]["parent"] = json!(parent);
                                }
                            }
                            Some(value)
                        })
                        .collect()
                })
                .unwrap_or_default(),
        };
        let news = if q.notifications == Some(true)
            && matches!(q.source.as_str(), "home" | "global" | "their-home")
        {
            sources_place::merge_news(&mut out, q, e, horizon, &placed)
        } else {
            Default::default()
        };
        sources_place::settle_rows(&mut out, q, e, horizon, &placed);
        if q.source == "channel"
            && !target.is_empty()
            && let Some(row) = super::channels::row(
                e,
                target,
                q.account.as_deref(),
                &converted
                    .as_ref()
                    .map(|q| q.filters.relay_hints.clone())
                    .unwrap_or_default(),
            )
        {
            out.insert(0, row);
        }
        if q.source == "profile" {
            out.insert(0, profile(e, target, q.account.as_deref()));
        }
        if q.source == "relay" && !target.is_empty() {
            out.insert(0, e.relay_head(target));
        }
        if !windowed {
            return (out, placed);
        }
        let header = pinned_header(&out).then(|| out[0].clone());
        let (start, end) = self.source_range(sub, e, &out);
        let end = end.min(out.len());
        out = out[start.min(end)..end].to_vec();
        sources_place::project_news(&mut out, q, e, &news);
        if let Some(header) = header
            && out.first().is_none_or(|row| row["key"] != header["key"])
        {
            out.insert(0, header);
        }
        (out, placed)
    }
}
pub(super) fn pinned_header(rows: &[Value]) -> bool {
    rows.first()
        .is_some_and(|row| matches!(row["kind"].as_str(), Some("profile" | "channel" | "relay")))
}
