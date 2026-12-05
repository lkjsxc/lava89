//! Build explicit publication inputs from verified lists and retained provenance.
use super::{
    Engine,
    publication_plan::{self, PublicationInput},
};
use lava89_protocol::NostrEvent;
impl Engine {
    pub(super) fn publication_routes(
        &self,
        event: &NostrEvent,
    ) -> Vec<publication_plan::Destination> {
        self.plan_publication(event).0
    }

    pub(super) fn plan_publication(
        &self,
        event: &NostrEvent,
    ) -> (
        Vec<publication_plan::Destination>,
        Option<String>,
        Vec<String>,
    ) {
        let mut own: Vec<String> = self
            .account_relays(&event.pubkey)
            .map(|(_, rs)| {
                rs.into_iter()
                    .filter(|r| r.write)
                    .map(|r| r.url)
                    .take(64)
                    .collect()
            })
            .unwrap_or_else(|| {
                self.network
                    .known
                    .values()
                    .filter(|r| r.write)
                    .take(64)
                    .map(|r| r.url.clone())
                    .collect()
            });
        if event.kind == 10002 {
            // Publish a relay-list transition to the new and previous outboxes.
            // New routes have priority; old routes still carry cap explanations.
            let next = event
                .tags
                .iter()
                .filter_map(|tag| {
                    if tag.first().is_none_or(|k| k != "r")
                        || !matches!(tag.get(2).map(String::as_str), None | Some("write"))
                    {
                        return None;
                    }
                    super::settings::strict_relay(tag.get(1)?)
                })
                .take(64)
                .collect::<Vec<_>>();
            own = next.into_iter().chain(own).collect();
        }
        let mut input = PublicationInput {
            own,
            deletion: event.kind == 5,
            ..Default::default()
        };
        // People-list tags describe stored lists, not message recipients.
        for person in super::publication_discovery::recipients(event) {
            input.inboxes.push(
                self.account_relays(&person)
                    .map(|(_, rs)| {
                        rs.into_iter()
                            .filter(|r| r.read)
                            .take(64)
                            .map(|r| r.url)
                            .collect()
                    })
                    .unwrap_or_default(),
            );
        }
        let context_limit = if input.deletion {
            publication_plan::NOTE_ROUTE_LIMIT + 64
        } else {
            64
        };
        if matches!(event.kind, 1 | 5 | 6 | 7 | 16 | 41 | 42) {
            for tag in event
                .tags
                .iter()
                .filter(|t| t.first().is_some_and(|k| k == "e"))
            {
                let Some(id) = tag.get(1) else {
                    continue;
                };
                if event.kind == 5 {
                    input.context.extend(self.network.published_routes(id));
                }
                input.context.extend(self.store.seen_on(id).iter().cloned());
                // Explicit signed references can also carry a relay hint.
                if let Some(hint) = tag.get(2) {
                    input.context.push(hint.clone());
                }
                if input.context.len() >= context_limit {
                    break;
                }
            }
        }
        if let Some(relation) = crate::comments::relation(event) {
            for scope in [relation.root, relation.parent] {
                if let Some(target) = scope.resolve(&self.store) {
                    input.context.extend(self.store.seen_on(&target.id));
                }
                if let Some(hint) = super::settings::strict_relay(&scope.hint) {
                    input.context.push(hint);
                }
            }
        }
        input.context.truncate(context_limit);
        let (author_list, default_routes) = if crate::kinds::durable_composer(event.kind) {
            let policy = self.note_route_policy(&event.pubkey);
            let defaults = self.note_write_routes(&event.pubkey, &mut input, &policy);
            input.context.retain(|url| policy.allows(url));
            for inbox in &mut input.inboxes {
                inbox.retain(|url| policy.allows(url));
            }
            (policy.list.map(|list| list.id), defaults)
        } else {
            (None, Vec::new())
        };
        let routes = if crate::kinds::durable_composer(event.kind) {
            publication_plan::plan_note(input)
        } else {
            publication_plan::plan(input)
        };
        (routes, author_list, default_routes)
    }
}
