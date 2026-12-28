//! The second round for a quoted post. Most quotes are on the reader's own relays, so those are asked first and
//! alone; only when they have all answered without it are the relays the quote itself names asked too.
//! At most 32 posts per view with four relays each, and eight relays per plan that the reader does not use.
use super::{
    network::Network,
    protocol::{Filters, Query, Source},
};
use crate::store::Store;
use lava89_protocol::{NostrEvent, NostrFilter};
use std::collections::{BTreeMap, BTreeSet};

pub(super) const OWNER: &str = "~hint:";
const STRANGERS: usize = 8;
const POSTS: usize = 32;
const RELAYS: usize = 4;
pub(super) type Hints = BTreeMap<String, Vec<String>>;
/// Missing quoted posts in reading order, each with the relays to ask.
pub(crate) type Named = Vec<(String, Vec<String>)>;

/// Where a missing quoted post may be: the relays its quote names, then its author's known write relays.
pub(crate) fn add(
    hints: &mut Named,
    store: &Store,
    quoting: &NostrEvent,
    (id, named, author): (&str, Vec<String>, Option<String>),
) {
    // NIP-18: ["q", id, relay, pubkey].
    let tagged = || {
        let mut tags = quoting.tags.iter();
        tags.find_map(|t| match t.as_slice() {
            [k, target, _, author, ..] if k == "q" && target == id => Some(author.clone()),
            _ => None,
        })
    };
    let writes = author
        .or_else(tagged)
        .and_then(|key| store.relay_list(&key))
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(url, _, write)| write.then_some(url));
    for url in named.into_iter().chain(writes) {
        let Some(url) = super::settings::strict_relay(&url) else {
            continue;
        };
        if let Some((_, relays)) = hints.iter_mut().find(|(known, _)| known == id) {
            if relays.len() < RELAYS && !relays.contains(&url) {
                relays.push(url);
            }
        } else if hints.len() < POSTS {
            hints.push((id.to_owned(), vec![url]));
        }
    }
}

impl Network {
    /// Wants for the posts the first round could not find. `kept` becomes the registry once this plan is made:
    /// a post named there stays "loading" until each of its relays has been asked.
    pub(super) fn hint_wants(
        &mut self,
        sub: &str,
        view: &Query,
        hints: Named,
        kept: &mut Hints,
        now: u64,
    ) -> Vec<(String, NostrFilter, Query)> {
        let mut wants = vec![];
        for (id, mut relays) in hints {
            let mut strangers: BTreeSet<_> = kept
                .values()
                .flatten()
                .filter(|url| self.stranger(url))
                .cloned()
                .collect();
            relays.retain(|url| {
                self.advertised_read_allowed(url)
                    && (!self.stranger(url)
                        || strangers.contains(url)
                        || (strangers.len() < STRANGERS && strangers.insert(url.clone())))
            });
            if self.first_round_over(&id) {
                // The ordinary routes already cover a hint that is one of them.
                relays.retain(|url| {
                    !self.asks(url, &id, |hinted| !hinted) && self.admit_reader(url, now)
                });
                if !relays.is_empty() {
                    wants.push((
                        format!("{OWNER}{sub}"),
                        NostrFilter {
                            ids: Some(vec![id.clone()]),
                            limit: Some(1),
                            ..Default::default()
                        },
                        Query {
                            source: Source::Custom,
                            account: view.account.clone(),
                            filters: Filters {
                                custom_relays: Some(relays.clone()),
                                ..Default::default()
                            },
                            ..Default::default()
                        },
                    ));
                }
            }
            let known = kept.entry(id).or_default();
            for url in relays {
                if !known.contains(&url) {
                    known.push(url);
                }
            }
        }
        wants
    }

    /// A relay named for this post that has not been asked for it yet.
    pub(super) fn hint_left(&self, id: &str) -> bool {
        self.reference_hints
            .get(id)
            .is_some_and(|relays| relays.iter().any(|url| !self.asks(url, id, |_| true)))
    }

    fn stranger(&self, url: &str) -> bool {
        !self.configured_reads.contains_key(url)
    }

    fn asks(&self, relay: &str, id: &str, round: impl Fn(bool) -> bool) -> bool {
        self.requests
            .values()
            .any(|r| r.relay == relay && r.names(id) && round(r.hinted()))
    }

    /// True once every ordinary read for the post has settled, and for as long as its second round is wanted.
    fn first_round_over(&self, id: &str) -> bool {
        let mut asked = false;
        for r in self.requests.values().filter(|r| r.names(id)) {
            if r.hinted() {
                return true;
            }
            if !(r.complete || r.eose) {
                return false;
            }
            asked = true;
        }
        asked && !self.verifying
    }
}

impl super::network::Request {
    fn names(&self, id: &str) -> bool {
        self.filter
            .ids
            .as_ref()
            .is_some_and(|ids| ids.iter().any(|key| key == id))
    }
    /// Only a quote asks for this read.
    pub(super) fn hinted(&self) -> bool {
        !self.members.is_empty() && self.members.iter().all(|m| m.starts_with(OWNER))
    }
}
