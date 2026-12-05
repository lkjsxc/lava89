//! NIP-22 identities, retained resolutions and relationship evidence.
use crate::store::{Event, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrEvent, is_event_id, is_pubkey};

pub(crate) const KIND: u64 = 1111;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Identity {
    Address(Coordinate),
    Event(String),
    External(String),
}
impl Identity {
    pub(crate) fn key(&self) -> String {
        match self {
            Self::Address(coordinate) => coordinate.to_string(),
            Self::Event(id) | Self::External(id) => id.clone(),
        }
    }
}

#[derive(Debug)]
pub(crate) struct Scope {
    pub identity: Identity,
    pub kind: Option<u64>,
    pub author: Option<String>,
    pub version: Option<String>,
    pub hint: String,
}

#[derive(Debug)]
pub(crate) struct Relation {
    pub root: Scope,
    pub parent: Scope,
}

#[derive(Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Evidence {
    Validated,
    Unresolved,
    Invalid,
}

fn tag<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a [String]> {
    event
        .tags
        .iter()
        .find(|t| t.first().is_some_and(|s| s == name))
        .map(Vec::as_slice)
}

fn part(tag: Option<&[String]>, index: usize) -> Option<&str> {
    tag?.get(index).map(String::as_str)
}

fn consistent(event: &NostrEvent, name: &str) -> bool {
    let mut values = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|s| s == name));
    let Some(first) = values.next() else {
        return true;
    };
    first.get(1).is_some_and(|value| {
        values.all(|t| {
            t.get(1) == Some(value) && (!matches!(name, "e" | "E") || t.get(3) == first.get(3))
        })
    })
}

fn scope(event: &NostrEvent, [a, e, k, p, i]: [&str; 5], root: bool) -> Option<Scope> {
    // The first lowercase p is the immediate parent. Later p tags can be recipients.
    if ![a, e, k, i].into_iter().all(|name| consistent(event, name))
        || (root && !consistent(event, p))
    {
        return None;
    }
    let (a, e, k, p, i) = (
        tag(event, a),
        tag(event, e),
        tag(event, k),
        tag(event, p),
        tag(event, i),
    );
    let kind_text = part(k, 1)?;
    let kind = kind_text.parse::<u64>().ok();
    let author = part(p, 1);
    let embedded = part(e, 3).filter(|author| !author.is_empty());
    if [author, embedded]
        .into_iter()
        .flatten()
        .any(|author| !is_pubkey(author))
        || matches!((author, embedded), (Some(p), Some(e)) if p != e)
    {
        return None;
    }
    let id = part(e, 1);
    if id.is_some_and(|id| !is_event_id(id)) {
        return None;
    }
    let (identity, hint) = if let Some(address) = part(a, 1) {
        let coordinate = Coordinate::parse(address).ok()?;
        if kind != Some(coordinate.kind.into())
            || author.or(embedded).is_some_and(|p| p != coordinate.pubkey)
            || i.is_some()
            || (root && id.is_some())
        {
            return None;
        }
        (Identity::Address(coordinate), part(a, 2))
    } else if let Some(id) = id {
        if i.is_some() || !kind.is_some_and(|kind| crate::kinds::policy(kind).openable) {
            return None;
        }
        (Identity::Event(id.into()), part(e, 2))
    } else {
        let identifier = part(i, 1).filter(|id| !id.is_empty())?;
        (Identity::External(identifier.into()), None)
    };
    let version = matches!(identity, Identity::Address(_))
        .then_some(id)
        .flatten();
    Some(Scope {
        identity,
        kind,
        author: author.map(str::to_owned),
        version: version.map(str::to_owned),
        hint: hint.unwrap_or_default().into(),
    })
}

pub(crate) fn relation(event: &NostrEvent) -> Option<Relation> {
    if event.kind != KIND {
        return None;
    }
    Some(Relation {
        root: scope(event, ["A", "E", "K", "P", "I"], true)?,
        parent: scope(event, ["a", "e", "k", "p", "i"], false)?,
    })
}

impl Scope {
    pub(crate) fn resolve(&self, store: &Store) -> Option<Event> {
        match &self.identity {
            Identity::Address(coordinate) => store.addressed(coordinate),
            Identity::Event(id) => store.get(id),
            Identity::External(_) => None,
        }
    }

    pub(crate) fn evidence(&self, store: &Store) -> Evidence {
        if let Some(id) = self.version.as_deref() {
            let key = self.identity.key();
            let known = store.get(id).map(|version| address(&version));
            if known.is_some_and(|coordinate| coordinate.as_deref() != Some(key.as_str()))
                || store
                    .superseded_article(id)
                    .is_some_and(|address| address != key.as_str())
            {
                return Evidence::Invalid;
            }
        }
        match self.resolve(store) {
            None => Evidence::Unresolved,
            Some(target)
                if Some(target.kind) != self.kind
                    || self.author.as_ref().is_some_and(|p| *p != target.pubkey) =>
            {
                Evidence::Invalid
            }
            Some(_) => Evidence::Validated,
        }
    }

    fn target_id(&self, store: &Store) -> Option<String> {
        if let Identity::Event(id) = &self.identity {
            return Some(id.clone());
        }
        self.resolve(store).map(|target| target.id.clone())
    }
}

impl Relation {
    pub(crate) fn parent_evidence(&self, store: &Store) -> Evidence {
        let root = self.root.evidence(store);
        let parent = self.parent.evidence(store);
        if root == Evidence::Invalid || parent == Evidence::Invalid {
            return Evidence::Invalid;
        }
        if self.parent.kind == Some(KIND) {
            if let Some(target) = self.parent.resolve(store)
                && relation(&target).is_none_or(|parent| {
                    parent.root.identity != self.root.identity
                        || parent.root.evidence(store) == Evidence::Invalid
                })
            {
                return Evidence::Invalid;
            }
        } else if !matches!(self.root.identity, Identity::External(_))
            && self.root.identity != self.parent.identity
            && !matches!((&self.root.identity, &self.parent.identity),
                (Identity::Event(id), Identity::Address(_))
                    if self.parent.version.as_ref() == Some(id)
                        && self.root.resolve(store).is_none_or(|target|
                            address(&target).as_deref() == Some(&self.parent.identity.key())))
        {
            return Evidence::Invalid;
        }
        parent
    }
}

/// A claimed exact parent remains available to render a gap across eviction or deletion.
pub(crate) fn parent(store: &Store, event: &NostrEvent) -> Option<String> {
    let relation = relation(event)?;
    (relation.parent_evidence(store) != Evidence::Invalid)
        .then(|| relation.parent.target_id(store))
        .flatten()
}

pub(crate) fn root(store: &Store, event: &NostrEvent) -> Option<String> {
    let relation = relation(event)?;
    (relation.root.evidence(store) != Evidence::Invalid
        && relation.parent_evidence(store) != Evidence::Invalid)
        .then(|| relation.root.target_id(store))
        .flatten()
}

/// Canonical address used by stable discussion and parent indexes.
pub(crate) fn address(event: &NostrEvent) -> Option<String> {
    if !matches!(event.kind, 0 | 3 | 10000..=19999 | 30000..=39999) {
        return None;
    }
    let identifier = if event.kind >= 30000 {
        part(tag(event, "d"), 1).unwrap_or("")
    } else {
        ""
    };
    Some(format!("{}:{}:{identifier}", event.kind, event.pubkey))
}
