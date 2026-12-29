//! NIP-88 polls: the options of a kind 1068, who voted (kind 1018), and where to ask for the votes.
//! At most 100 options per poll; eight visible polls per view, four named relays each, and eight relays per view
//! that the reader does not use.
use super::{
    network::{Network, want_key},
    protocol::{Filters, Query, Source},
};
use crate::store::{Event, Store};
use lava89_protocol::{NostrEvent, NostrFilter};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Reads for a view that never keep it loading. Unlike a prefetch, they may open a connection.
pub(super) const OWNER: &str = "~votes:";
const KIND: u64 = 1068;
pub(super) const VOTE: u64 = 1018;
const OPTIONS: usize = 100;
const POLLS: usize = 8;
const RELAYS: usize = 4;
const STRANGERS: usize = 8;

pub(super) struct Poll<'a> {
    /// Option ids and labels, in the author's order. A repeated id keeps its first label.
    pub options: Vec<(&'a str, &'a str)>,
    pub multiple: bool,
    /// Seconds. A vote after it does not count.
    pub ends_at: Option<u64>,
}

/// The votes held here: one per person, their latest within the poll's time.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Tally {
    pub voters: usize,
    /// How many chose each option, in the poll's order.
    pub votes: Vec<usize>,
    /// The options the reader chose, by position.
    pub mine: BTreeSet<usize>,
}

/// How far the votes have been read from the relays asked.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Read {
    Unread,
    Done,
    /// A relay held more votes than one answer carries.
    Partial,
}

fn value<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    let mut tags = event.tags.iter();
    tags.find(|tag| tag.first().is_some_and(|key| key == name))
        .and_then(|tag| tag.get(1))
        .map(String::as_str)
}

/// None for another kind, and for a poll that offers nothing to choose.
pub(super) fn poll(event: &NostrEvent) -> Option<Poll<'_>> {
    if event.kind != KIND {
        return None;
    }
    let mut options: Vec<(&str, &str)> = Vec::new();
    for tag in &event.tags {
        if let [name, id, rest @ ..] = tag.as_slice()
            && name == "option"
            && options.len() < OPTIONS
            && !options.iter().any(|(known, _)| known == id)
        {
            let label = rest.first().map_or("", |label| label.trim());
            options.push((id, if label.is_empty() { id } else { label }));
        }
    }
    (!options.is_empty()).then(|| Poll {
        options,
        multiple: value(event, "polltype") == Some("multiplechoice"),
        ends_at: value(event, "endsAt").and_then(|at| at.parse().ok()),
    })
}

/// The positions a vote names: its first response alone, or each once when several may be chosen.
fn choices(poll: &Poll<'_>, vote: &NostrEvent) -> BTreeSet<usize> {
    vote.tags
        .iter()
        .filter(|tag| tag.first().is_some_and(|key| key == "response"))
        .take(if poll.multiple { usize::MAX } else { 1 })
        .filter_map(|tag| {
            let id = tag.get(1)?;
            poll.options.iter().position(|(known, _)| known == id)
        })
        .collect()
}

pub(super) fn tally(store: &Store, id: &str, poll: &Poll<'_>, account: Option<&str>) -> Tally {
    let mut latest: HashMap<String, Event> = HashMap::new();
    for vote in store.referencing(id) {
        if vote.kind != VOTE
            || value(&vote, "e") != Some(id)
            || poll.ends_at.is_some_and(|end| vote.created_at > end)
        {
            continue;
        }
        // Two votes of one second: the lower id, as for replaceable events.
        let newer = latest
            .get(&vote.pubkey)
            .is_none_or(|held| (vote.created_at, &held.id) > (held.created_at, &vote.id));
        if newer {
            latest.insert(vote.pubkey.clone(), vote);
        }
    }
    let mut tally = Tally {
        voters: 0,
        votes: vec![0; poll.options.len()],
        mine: BTreeSet::new(),
    };
    for (voter, vote) in &latest {
        let chosen = choices(poll, vote);
        tally.voters += usize::from(!chosen.is_empty());
        for &at in &chosen {
            tally.votes[at] += 1;
        }
        if Some(voter.as_str()) == account {
            tally.mine = chosen;
        }
    }
    tally
}

/// A relay sends its newest first, so votes after the end would push out the ones that count.
fn votes_filter(event: &NostrEvent) -> NostrFilter {
    NostrFilter {
        kinds: Some(vec![VOTE]),
        tags: BTreeMap::from([("e".to_owned(), vec![event.id.clone()])]),
        // Relays read it as a signed number.
        until: poll(event)
            .and_then(|poll| poll.ends_at)
            .filter(|end| i64::try_from(*end).is_ok()),
        limit: Some(500),
        ..Default::default()
    }
}

/// The relays a poll asks its voters to answer on.
pub(super) fn named(poll: &NostrEvent) -> Vec<String> {
    let mut relays: Vec<String> = Vec::new();
    for tag in &poll.tags {
        if let [name, url, ..] = tag.as_slice()
            && name == "relay"
            && let Some(url) = super::settings::strict_relay(url)
            && !relays.contains(&url)
        {
            relays.push(url);
        }
    }
    relays
}

/// The polls a view asks the votes of.
pub(super) fn among(shown: &[Event]) -> Vec<Event> {
    let polls = shown.iter().filter(|event| poll(event).is_some());
    polls.take(POLLS).cloned().collect()
}

impl Network {
    /// Wants for the votes on the polls a view shows: from the view's own relays, and from those the poll names, where
    /// its voters answer.
    pub(super) fn poll_wants(
        &mut self,
        wants: &mut Vec<(String, NostrFilter, Query)>,
        sub: &str,
        view: &Query,
        polls: &[Event],
        now: u64,
    ) {
        let owner = format!("{OWNER}{sub}");
        let mut strangers = BTreeSet::new();
        for event in polls {
            let filter = votes_filter(event);
            // The reader's own vote can be older than all that one answer carries.
            wants.push((owner.clone(), filter.clone(), view.clone()));
            if let Some(account) = &view.account
                && self.votes_read(event) == Read::Partial
            {
                let mut own = filter.clone();
                own.authors = Some(vec![account.clone()]);
                own.limit = Some(1);
                wants.push((owner.clone(), own, view.clone()));
            }
            let mut relays = Vec::new();
            for url in named(event) {
                let stranger = !self.configured_reads.contains_key(&url);
                let full = strangers.len() >= STRANGERS && !strangers.contains(&url);
                if relays.len() < RELAYS
                    && !(stranger && full)
                    && self.advertised_read_allowed(&url)
                    && self.admit_reader(&url, now)
                {
                    if stranger {
                        strangers.insert(url.clone());
                    }
                    relays.push(url);
                }
            }
            if !relays.is_empty() {
                let query = Query {
                    source: Source::Custom,
                    account: view.account.clone(),
                    filters: Filters {
                        custom_relays: Some(relays.clone()),
                        ..Default::default()
                    },
                    ..Default::default()
                };
                // A poll author can name any relay. Never identify a reader there just
                // for opening the view. Ask for one older public page instead.
                for r in self.requests.values().filter(|r| {
                    (r.page_eose || r.eose)
                        && r.received.len() >= r.page_limit
                        && want_key::same(&r.page_filter, &filter)
                        && relays.contains(&r.relay)
                }) {
                    if let Some(until) = r.oldest.and_then(|at| at.checked_sub(1)) {
                        let mut older = query.clone();
                        older.filters.custom_relays = Some(vec![r.relay.clone()]);
                        let mut page = filter.clone();
                        page.until = Some(until);
                        wants.push((owner.clone(), page, older));
                    }
                }
                wants.push((owner.clone(), filter, query));
            }
        }
    }

    pub(super) fn votes_read(&self, poll: &NostrEvent) -> Read {
        let filter = votes_filter(poll);
        let mut read = Read::Unread;
        for r in self.requests.values() {
            if (r.page_eose || r.eose) && want_key::same(&r.page_filter, &filter) {
                if r.received.len() >= r.page_limit {
                    return Read::Partial;
                }
                if !self.verifying {
                    read = Read::Done;
                }
            }
        }
        read
    }
}
