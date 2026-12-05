//! Missing inbox lists are read during the discovery window while own delivery proceeds.
use super::{
    Engine,
    network::Network,
    protocol::{Query, Source},
    publication_plan::Destination,
};
use lava89_protocol::{NostrEvent, NostrFilter};
pub(super) fn recipients(event: &NostrEvent) -> Vec<String> {
    if !crate::kinds::policy(event.kind).publication_recipients {
        return vec![];
    }
    let mut others: std::collections::BTreeSet<_> = event
        .tags
        .iter()
        .filter(|tag| tag.first().is_some_and(|key| key == "p"))
        .filter_map(|tag| tag.get(1))
        .filter(|person| *person != &event.pubkey && lava89_protocol::is_pubkey(person))
        .cloned()
        .collect();
    let mut people = Vec::new();
    if let Some(relation) = crate::comments::relation(event) {
        for person in [relation.root.author, relation.parent.author]
            .into_iter()
            .flatten()
        {
            if person != event.pubkey && !people.contains(&person) {
                others.remove(&person);
                people.push(person);
            }
        }
    }
    people.extend(others.into_iter().take(32 - people.len()));
    people
}
impl Engine {
    pub(super) fn publication_wants(&mut self, now: u64) -> Vec<(String, NostrFilter, Query)> {
        let updates: Vec<_> = self
            .network
            .publications
            .iter()
            .filter(|(_, p)| {
                crate::kinds::durable_composer(p.event.kind) && now < p.delivery_until()
            })
            .map(|(id, p)| {
                (
                    id.clone(),
                    p.author_list.clone(),
                    !p.recovery_only && now < p.deadline,
                    self.note_route_policy(&p.event.pubkey),
                )
            })
            .collect();
        for (id, previous, discover, policy) in updates {
            self.network.apply_note_opt_out(&id, &policy.blocked);
            if !discover {
                continue;
            }
            let Some(list) = policy
                .list
                .as_ref()
                .filter(|list| Some(&list.id) != previous.as_ref())
            else {
                continue;
            };
            if let Some(p) = self.network.publications.get_mut(&id) {
                p.author_list = Some(list.id.clone());
                p.author_route_wait_until = 0;
            }
            let routes = super::note_routes::refreshed_destinations(list, &policy);
            self.network.extend_publication(&id, routes, now, true);
        }
        let jobs: Vec<_> = self
            .network
            .publications
            .iter()
            .filter(|(_, p)| p.discovery_pending && now < p.deadline)
            .map(|(id, p)| (id.clone(), p.event.clone(), p.recipients.clone()))
            .collect();
        let mut wants = vec![];
        for (id, event, people) in jobs {
            let missing: Vec<_> = people
                .into_iter()
                .filter(|p| {
                    self.store.replaceable(p, 10002).is_none()
                        && !self.network.list_loaded(&self.store, p, 10002)
                })
                .collect();
            self.network.set_unresolved_recipients(&id, missing.len());
            let routes = self.publication_routes(&event);
            self.network.extend_publication(&id, routes, now, false);
            if let Some(p) = self.network.publications.get_mut(&id) {
                p.discovery_pending = !missing.is_empty();
                p.recipients = missing.clone();
            }
            for person in missing {
                let filter = NostrFilter {
                    authors: Some(vec![person]),
                    kinds: Some(vec![10002]),
                    limit: Some(1),
                    ..Default::default()
                };
                let mut routes = self.network.read_routes(
                    &filter,
                    &Query::default(),
                    &self.store,
                    &mut super::weights::PlanWeights::new(&self.store, &self.private_lists),
                    now,
                );
                if routes.is_empty() {
                    routes = self
                        .network
                        .relay_order
                        .iter()
                        .filter(|url| {
                            self.discovery_relays.contains(url)
                                || self
                                    .network
                                    .known
                                    .get(*url)
                                    .is_some_and(|r| r.write || r.search)
                        })
                        .take(2)
                        .cloned()
                        .collect();
                }
                for relay in routes {
                    wants.push((
                        format!("~publication:{id}"),
                        filter.clone(),
                        Query {
                            source: Source::Relay,
                            target: Some(relay),
                            ..Default::default()
                        },
                    ));
                }
            }
        }
        wants
    }
}
impl Network {
    fn extend_publication(
        &mut self,
        id: &str,
        mut routes: Vec<Destination>,
        now: u64,
        author_update: bool,
    ) {
        let Some(p) = self.publications.get(id) else {
            return;
        };
        // Author refresh adds outboxes; recipient discovery adds inbox/context.
        routes.retain(|d| {
            (d.rule == "own") == author_update
                && p.deliveries
                    .get(&d.url)
                    .is_none_or(|state| state == "skipped")
        });
        if routes.is_empty() {
            return;
        }
        let note = crate::kinds::durable_composer(p.event.kind);
        let deadline = p.deadline;
        let limit = if note {
            super::publication_plan::NOTE_ROUTE_LIMIT
        } else {
            20
        };
        let mut count = p.deliveries.len();
        let mut inbox = p.inbox_routes;
        for d in routes.iter_mut().filter(|d| d.state == "pending") {
            let previously_admitted = self
                .publications
                .get(id)
                .is_some_and(|p| p.deliveries.contains_key(&d.url));
            let reason = if count >= limit && !previously_admitted {
                Some("capacity")
            } else if !note && inbox >= 8 && d.rule != "own" {
                Some("inbox-cap")
            } else if !note && !self.admit_non_note_route(&d.url, now) {
                Some("capacity")
            } else {
                None
            };
            if let Some(reason) = reason {
                d.state = "skipped".into();
                d.reason = Some(reason.into());
                continue;
            }
            let Some(p) = self.publications.get_mut(id) else {
                return;
            };
            count += usize::from(
                p.deliveries
                    .insert(d.url.clone(), "pending".into())
                    .is_none(),
            );
            inbox += usize::from(d.rule != "own");
            p.inbox_routes = inbox;
            if note {
                p.waiting.push_back(d.url.clone());
            } else {
                p.route_deadlines.insert(d.url.clone(), (deadline, None));
            }
        }
        let Some(p) = self.publications.get(id) else {
            return;
        };
        let output = super::protocol::Output::Delivery {
            req: p.req.clone(),
            deliveries: p.delivery(),
        };
        self.extend_publication_history(id, routes);
        self.output.push(output);
    }
}
