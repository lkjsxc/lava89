use super::sources_place::{self, Placed};
use super::*;
use crate::engine::{Engine, query, rows};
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
        let store = &e.store;
        let horizon = self.history_horizon(sub, e);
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
                let facts = json!({"events":store.len(),"eventPayloadBytes":store.payload_bytes(),"cacheManagedBytes":store.managed_bytes(),"pendingPersistenceOverheadBytes":e.pending.overhead_bytes(),"verified":e.verified,"rejected":e.rejected,"dropped":e.dropped,"persistenceQueue":e.pending.len(),"timings":e.metrics,"visibilityEvidence":e.visibility_diagnostics(),"relayStatistics":e.network.stats(),"protocol":PROTOCOL_VERSION});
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
            "emoji-list" => super::emoji_list::rows(e, q.account.as_deref()),
            "emoji" => crate::engine::emoji::rows(store, q.account.as_deref())
                .into_iter()
                .map(super::emoji::entry)
                .collect(),
            "notifications" => super::notifications::visible(q, e, horizon),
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
                    query::events_with_placement(store, &bounded)
                        .into_iter()
                        .filter(|(event, _)| crate::kinds::policy(event.kind).openable)
                        .filter_map(|(event, at)| {
                            placed.insert(event.id.clone(), at.saturating_mul(1000));
                            let position = match &thread {
                                Some(positions) => Some(*positions.get(&event.id)?),
                                None => None,
                            };
                            let shown = if event.kind == 6
                                && !query::their_repost(store, converted, &event)
                                && q.source != "thread"
                                && !(q.source == "profile" && q.show.as_deref() == Some("all"))
                            {
                                crate::engine::acts::target(&event).and_then(|id| store.get(&id))?
                            } else {
                                event
                            };
                            if !crate::kinds::policy(shown.kind).openable {
                                return None;
                            }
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
        if q.notifications == Some(true)
            && matches!(q.source.as_str(), "home" | "global" | "their-home")
        {
            sources_place::merge_news(&mut out, q, e, horizon, &placed);
        }
        if let Some(at) = horizon {
            out.retain(|row| {
                sources_place::time(row, &placed).is_none_or(|time| time / 1000 >= at)
            });
        }
        for row in &mut out {
            super::quote_state::settle(row, e, q.account.as_deref());
            super::quote_state::unconfirmed(row, e, q.account.as_deref());
            // Profile rows are rebuilt here, including revealed notes and patches.
            if q.source == "profile"
                && q.show.as_deref() == Some("all")
                && let Some(fields) = row.as_object_mut()
            {
                fields.remove("repostedBy");
            }
            if !row["hidden"].is_object()
                && row["id"]
                    .as_str()
                    .is_some_and(|id| e.network.pending_event(id))
            {
                row["pending"] = json!(true);
                if row["id"]
                    .as_str()
                    .is_some_and(|id| e.network.connecting_event(id))
                {
                    row["connecting"] = json!(true);
                }
            }
        }
        let mut keys = std::collections::HashSet::new();
        out.retain(|r| keys.insert(r["key"].clone().to_string()));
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
pub(super) fn person(e: &Engine, p: &str, account: Option<&str>, weight: u64) -> Value {
    let store = &e.store;
    json!({"kind":"person","key":p,"weight":weight,"author":super::note::author(&rows::author(store,p)),
        "about":store.profile(p).map(|p|p.about.lines().next().unwrap_or("").chars().take(160).collect::<String>()).unwrap_or_default(),
        "followed":account.and_then(|a|store.follows(a)).is_some_and(|f|f.iter().any(|key|key==p)),"followsYou":store.follows(p).is_some_and(|f|account.is_some_and(|a|f.iter().any(|key|key==a))),"self":account==Some(p)})
}
fn profile(e: &Engine, p: &str, account: Option<&str>) -> Value {
    use crate::content::Segment::*;
    let store = &e.store;
    let a = rows::author(store, p);
    let mut result = person(
        e,
        p,
        account,
        crate::engine::weights::Weights::new(store, &e.private_lists, account).person(p),
    );
    result["kind"] = json!("profile");
    result["key"] = json!(format!("profile:{p}"));
    let meta = store.profile(p).unwrap_or_default();
    let metadata = store.replaceable(p, 0);
    if account == Some(p) && e.writable_profile_account.as_deref() == account {
        result["edit"] = crate::store::Profile::edit_fields(
            metadata.as_ref().map(|event| event.content.as_str()),
        );
    }
    let emoji = metadata
        .as_ref()
        .map(|event| rows::event_emoji(event))
        .unwrap_or_default();
    let segments = crate::content::segments(&meta.about, &emoji)
        .into_iter()
        .map(|s| match s {
            Text(text) => json!({"k":"text","text":text}),
            Link(url) => super::note::link(&url),
            Mention(key) => super::note::mention(&rows::author(store, &key)),
            Quote { id, reference, .. } => {
                super::references::inline_note(Some(store), &id, reference.as_deref())
            }
            Ref(bech32) => super::references::inline(Some(store), &bech32, false),
            Emoji { code, url } => super::emoji::inline(store, metadata.as_deref(), &code, &url),
            _ => json!({"k":"text","text":""}),
        })
        .collect::<Vec<_>>();
    result["about"] = json!(segments);
    result["banner"] = json!(meta.banner);
    result["website"] = json!(meta.website);
    result["lud16"] = json!(meta.lud16);
    super::counts::profile(&mut result, e, p);

    result["muted"] = json!(crate::engine::settings::list_has(
        store,
        &e.private_lists,
        account,
        10000,
        "p",
        p
    ));
    result["relays"] = json!(
        store
            .relay_list(p)
            .unwrap_or_default()
            .into_iter()
            .filter(|(_, _, w)| *w)
            .map(|(url, _, _)| url)
            .collect::<Vec<_>>()
    );
    result["author"] = super::note::author(&a);
    result
}
