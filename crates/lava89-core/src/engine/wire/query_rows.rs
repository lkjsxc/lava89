use super::Session;
use crate::engine::Engine;
use serde_json::{Value, json};

impl Session {
    pub(super) fn projects_source(&self, sub: &str) -> bool {
        self.queries.get(sub).is_some_and(|q| {
            q.notifications == Some(true)
                || matches!(
                    q.source.as_str(),
                    "people"
                        | "channels"
                        | "channel"
                        | "thread"
                        | "profile"
                        | "relay"
                        | "followers"
                        | "following"
                        | "mutes"
                        | "list"
                        | "notifications"
                        | "bookmarks"
                        | "pins"
                        | "zaps"
                        | "calendar"
                        | "live"
                        | "stream"
                        | "badges"
                        | "follow-packs"
                        | "relays"
                        | "media-servers"
                        | "emoji"
                        | "emoji-prefetch"
                        | "emoji-list"
                        | "emoji-sets"
                )
        })
    }
    pub(super) fn rows(
        &self,
        sub: &str,
        items: &[crate::engine::rows::Row],
        engine: &Engine,
    ) -> Vec<Value> {
        let q = self.queries.get(sub);
        let raw = q
            .and_then(|query| query.applet.as_ref())
            .filter(|read| read.events);
        if self.projects_source(sub) {
            return self.source_rows(sub, engine);
        }
        items
            .iter()
            .filter(|r| {
                raw.is_some()
                    || !matches!(r.kind, 6 | 16)
                    // A repost can itself be the selected target of another repost.
                    || !r.reposts.is_empty()
                    // A muted repost keeps its own covered slot (query_hidden::muted_repost).
                    || r.hidden_reason.is_some()
            })
            .map(|r| {
                if let Some(read) = raw {
                    if r.hidden_reason.is_none()
                        && let Some(event) = engine.store.get(&r.id)
                        && crate::engine::custom_feed::applet::raw(&event)
                    {
                        if read.manifests
                            && let Ok(mut manifest) = crate::napplet::Manifest::from_verified(&event)
                        {
                            let relays = super::deep_links::seen_relays(&event.id, &engine.store);
                            if !relays.is_empty() {
                                manifest.share_reference =
                                    super::generic_face::copy_reference(&event, Some(relays))
                                        .map(|(_, reference)| reference);
                            }
                            return json!({"kind":"applet-event","key":r.id,"event":&*event,"manifest":manifest});
                        }
                        let mut row = json!({"kind":"applet-event","key":r.id,"event":&*event});
                        if let Some(reaction) = super::napplet_reaction::row(engine, &event) {
                            row["nappletReaction"] = reaction;
                        }
                        return row;
                    }
                    return json!({"kind":"applet-event","key":r.id});
                }
                // Native windows already named `r` from the view's Order.
                let mut row =
                    self.project_note(sub, engine, r, super::projected_note::Naming::Native);
                super::quote_state::settle_for_query(&mut row, engine, q);
                if let Some(q) = q.filter(|q| q.source == "home") {
                    super::quote_state::home_delivery(&mut row, engine, q.account.as_deref());
                }
                row
            })
            .collect()
    }
}
