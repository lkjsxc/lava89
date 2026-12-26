//! Namespaced clients for one SharedWorker/leader host. No cross-client leakage.
mod output;

use super::protocol::Input;
use std::collections::{BTreeMap, BTreeSet};

// Each of client info and emoji history used to allow eight reads of eight
// requests. Keep that worst-case fanout separately for each service.
const MAX_SHARED_READ_WAITERS: usize = 64;

/// Reserve the first waiter even for reads that have yet to start. Only
/// additional waiters compete for the remaining slots, released on close or reply.
pub(super) fn can_join_read(read_limit: usize, counts: impl Iterator<Item = usize>) -> bool {
    let extra = counts.map(|n| n.saturating_sub(1)).sum::<usize>();
    extra < MAX_SHARED_READ_WAITERS.saturating_sub(read_limit)
}

#[derive(Default)]
struct Client {
    subs: BTreeSet<String>,
    deliveries: BTreeSet<String>,
    visible: BTreeSet<String>,
    last_seen: u64,
    page_hidden: bool,
    focused: Option<String>,
}
#[derive(Default)]
pub struct Clients {
    clients: BTreeMap<u64, Client>,
    next: u64,
}
impl Clients {
    pub fn subscription(&self, client: u64, local: &str) -> Option<String> {
        let sub = format!("{client}:{local}");
        self.clients
            .get(&client)?
            .subs
            .contains(&sub)
            .then_some(sub)
    }
    pub fn connect(&mut self, now: u64) -> Option<u64> {
        if self.clients.len() >= 32 {
            return None;
        }
        self.next = self.next.saturating_add(1);
        self.clients.insert(
            self.next,
            Client {
                last_seen: now,
                ..Default::default()
            },
        );
        Some(self.next)
    }
    pub fn input(&mut self, id: u64, input: Input, now: u64) -> Vec<Input> {
        let Some(c) = self.clients.get_mut(&id) else {
            return vec![];
        };
        c.last_seen = now;
        let ns = |s: String| format!("{id}:{s}");
        let input = match input {
            Input::DeliveryWatch { reqs } => {
                c.deliveries = reqs.into_iter().take(128).map(ns).collect();
                return vec![Input::DeliveryWatch {
                    reqs: self
                        .clients
                        .values()
                        .flat_map(|c| c.deliveries.iter().cloned())
                        .collect(),
                }];
            }
            Input::Open { sub, query } => {
                let sub = ns(sub);
                c.subs.insert(sub.clone());
                c.visible.insert(sub.clone());
                Input::Open { sub, query }
            }
            Input::OpenVisible {
                sub,
                query,
                visible,
                window,
                reference_viewport,
            } => {
                let sub = ns(sub);
                let visible = visible && !c.page_hidden;
                c.subs.insert(sub.clone());
                if visible {
                    c.visible.insert(sub.clone());
                } else {
                    c.visible.remove(&sub);
                }
                Input::OpenVisible {
                    sub,
                    query,
                    visible,
                    window,
                    reference_viewport,
                }
            }
            Input::Close { sub } => {
                let sub = ns(sub);
                c.subs.remove(&sub);
                c.visible.remove(&sub);
                if c.focused.as_ref() == Some(&sub) {
                    c.focused = None;
                }
                Input::Close { sub }
            }
            Input::References { sub, ids } => Input::References { sub: ns(sub), ids },
            Input::Reading { sub, id } => Input::Reading { sub: ns(sub), id },
            Input::RetryHistory { sub } => Input::RetryHistory { sub: ns(sub) },
            Input::CacheRead { sub, ids } => Input::CacheRead { sub: ns(sub), ids },
            mut window @ (Input::Window { .. } | Input::WindowAtMonth { .. }) => {
                let (Input::Window { sub, .. } | Input::WindowAtMonth { sub, .. }) = &mut window
                else {
                    unreachable!();
                };
                *sub = ns(std::mem::take(sub));
                window
            }
            Input::FollowHead {
                sub,
                through,
                after,
            } => Input::FollowHead {
                sub: ns(sub),
                through,
                after,
            },
            Input::WindowAtTime {
                sub,
                at,
                before,
                after,
            } => Input::WindowAtTime {
                sub: ns(sub),
                at,
                before,
                after,
            },
            Input::Action {
                req,
                account,
                action,
            } => Input::Action {
                req: ns(req),
                account,
                action,
            },
            Input::Signed { req, event, error } => Input::Signed {
                req: ns(req),
                event,
                error,
            },
            Input::Hint {
                visible_subs,
                focused_sub,
                page_hidden,
                idle,
                save_data,
            } => {
                c.page_hidden = page_hidden;
                c.visible = if page_hidden {
                    BTreeSet::new()
                } else {
                    visible_subs
                        .into_iter()
                        .map(ns)
                        .filter(|s| c.subs.contains(s))
                        .collect()
                };
                c.focused = focused_sub.map(ns).filter(|s| c.visible.contains(s));
                let focused_sub = self
                    .clients
                    .values()
                    .filter(|c| c.focused.is_some())
                    .max_by_key(|c| c.last_seen)
                    .and_then(|c| c.focused.clone());
                return vec![Input::Hint {
                    focused_sub,
                    visible_subs: self
                        .clients
                        .values()
                        .flat_map(|c| c.visible.iter().cloned())
                        .collect(),
                    page_hidden: self.clients.values().all(|c| c.page_hidden),
                    idle,
                    save_data,
                }];
            }
            other => other,
        };
        vec![input]
    }
    pub fn park(&mut self, id: u64) -> Option<BTreeSet<String>> {
        let client = self.clients.get_mut(&id)?;
        client.visible.clear();
        client.focused = None;
        client.page_hidden = true;
        Some(std::mem::take(&mut client.subs))
    }
    pub fn disconnect(&mut self, id: u64) -> Vec<Input> {
        self.clients
            .remove(&id)
            .map(|c| {
                let mut inputs: Vec<_> =
                    c.subs.into_iter().map(|sub| Input::Close { sub }).collect();
                inputs.push(Input::DeliveryWatch {
                    reqs: self
                        .clients
                        .values()
                        .flat_map(|c| c.deliveries.iter().cloned())
                        .collect(),
                });
                inputs
            })
            .unwrap_or_default()
    }
    pub fn heartbeat(&mut self, id: u64, now: u64) {
        if let Some(c) = self.clients.get_mut(&id) {
            c.last_seen = now;
        }
    }
    pub fn expire(&mut self, now: u64) -> Vec<u64> {
        // Hosts require a hint heartbeat at least once per minute. Three minutes
        // tolerate background throttling; suspended clients reopen after expiry.
        self.clients
            .iter()
            .filter(|(_, c)| now.saturating_sub(c.last_seen) > 180000)
            .map(|(id, _)| *id)
            .collect()
    }
}
