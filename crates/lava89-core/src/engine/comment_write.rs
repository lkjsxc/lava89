//! Authoring requires a resolved article and a verified, bounded ancestor chain.
use crate::{
    comments::{self, Evidence, Identity, KIND, Scope},
    store::{Event, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrTag, UnsignedNostrEvent};
use sha2::{Digest, Sha256};

use super::protocol::CommentTarget;

const ARTICLE: u64 = 30023;
const MAX_HOPS: usize = 32;

pub(super) struct Context {
    root: Scope,
    article: Event,
    parent: Event,
}

fn live(store: &Store, event: &Event, at: u64) -> bool {
    !store
        .expires_at(&event.id)
        .is_some_and(|expires| expires <= at)
}

pub(super) fn context(store: &Store, id: &str, at: u64) -> Result<Context, &'static str> {
    let parent = store.get(id).ok_or("target-unavailable")?;
    if !live(store, &parent, at) {
        return Err("target-unavailable");
    }
    if parent.kind == ARTICLE {
        let coordinate = comments::address(&parent)
            .and_then(|address| Coordinate::parse(&address).ok())
            .ok_or("comment-context-invalid")?;
        let root = Scope {
            identity: Identity::Address(coordinate),
            kind: Some(ARTICLE),
            author: Some(parent.pubkey.clone()),
            version: None,
            hint: String::new(),
        };
        if root.resolve(store).is_none_or(|current| current.id != id) {
            return Err("comment-context-stale");
        }
        return Ok(Context {
            root,
            article: parent.clone(),
            parent,
        });
    }

    let root = comments::relation(&parent)
        .ok_or("comment-context-invalid")?
        .root;
    if root.kind != Some(ARTICLE) || matches!(root.identity, Identity::External(_)) {
        return Err("comment-context-invalid");
    }
    let article = resolve(store, &root, at)?;
    let mut current = parent.clone();
    for _ in 0..MAX_HOPS {
        let relation = comments::relation(&current).ok_or("comment-context-invalid")?;
        if relation.root.identity != root.identity
            || relation.parent_evidence(store) == Evidence::Invalid
        {
            return Err("comment-context-invalid");
        }
        resolve(store, &relation.root, at)?;
        let next = resolve(store, &relation.parent, at)?;
        if next.id == article.id {
            return Ok(Context {
                root,
                article,
                parent,
            });
        }
        if next.kind != KIND {
            return Err("comment-context-invalid");
        }
        current = next;
    }
    Err("comment-context-limit")
}

fn resolve(store: &Store, scope: &Scope, at: u64) -> Result<Event, &'static str> {
    if scope.evidence(store) == Evidence::Invalid {
        return Err("comment-context-invalid");
    }
    let event = scope.resolve(store).ok_or("target-unavailable")?;
    if scope.author.as_deref() != Some(event.pubkey.as_str()) {
        return Err("comment-context-invalid");
    }
    if !live(store, &event, at) {
        return Err("target-unavailable");
    }
    Ok(event)
}

impl Context {
    pub(super) fn token(&self, account: &str) -> String {
        let mut hash = Sha256::new();
        hash.update(b"lava89/nip22\0");
        hash.update(account.as_bytes());
        hash.update(self.parent.id.as_bytes());
        // The parent ID commits to its root tags. Only a direct draft addresses a revision.
        lava89_nips::hex(&hash.finalize())
    }

    pub(super) fn tags(&self, store: &Store) -> Vec<NostrTag> {
        let root_hint = hint(store, &self.article, &self.root.hint);
        let parent_hint = hint(store, &self.parent, "");
        let key = self.root.identity.key();
        let root_tag = match self.root.identity {
            Identity::Address(_) => vec!["A".into(), key.clone(), root_hint.clone()],
            _ => vec![
                "E".into(),
                key.clone(),
                root_hint,
                self.article.pubkey.clone(),
            ],
        };
        let mut tags = vec![
            root_tag,
            vec!["K".into(), ARTICLE.to_string()],
            vec!["P".into(), self.article.pubkey.clone()],
        ];
        if self.parent.kind == ARTICLE {
            tags.push(vec!["a".into(), key, parent_hint.clone()]);
        }
        tags.extend([
            vec![
                "e".into(),
                self.parent.id.clone(),
                parent_hint,
                self.parent.pubkey.clone(),
            ],
            vec!["k".into(), self.parent.kind.to_string()],
            vec!["p".into(), self.parent.pubkey.clone()],
        ]);
        tags
    }
}

fn hint(store: &Store, event: &Event, preferred: &str) -> String {
    let seen = store.seen_on(&event.id);
    seen.iter()
        .find(|url| url.as_str() == preferred)
        .or_else(|| seen.first())
        .and_then(|url| super::settings::strict_relay(url))
        .unwrap_or_default()
}

pub(super) fn check(
    store: &Store,
    account: &str,
    target: &CommentTarget,
    at: u64,
) -> Result<Context, &'static str> {
    if store.superseded_article(&target.parent_id).is_some()
        && store.lease(&target.parent_id).is_none()
    {
        return Err("comment-context-stale");
    }
    let context = context(store, &target.parent_id, at)?;
    if context.token(account) != target.context_token {
        return Err("comment-context-stale");
    }
    Ok(context)
}

impl super::Engine {
    pub fn invalidate_comment_signing(&mut self) {
        let requests: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, pending)| pending.comment_target.is_some())
            .map(|(req, _)| req.clone())
            .collect();
        for req in requests {
            self.refuse_sign(req, "comment-context-stale");
        }
    }
}

pub(super) fn build(
    store: &Store,
    event: &mut UnsignedNostrEvent,
    target: &CommentTarget,
    content: String,
    tags: Vec<NostrTag>,
) -> Result<(), &'static str> {
    let context = check(store, &event.pubkey, target, event.created_at)?;
    if content.len() > 65536 || tags.len() > 1000 {
        return Err("event-too-large");
    }
    if tags.iter().any(|tag| {
        !matches!(
            tag.first().map(String::as_str),
            Some("q" | "p" | "emoji" | "imeta" | "content-warning")
        )
    }) {
        return Err("comment-context-invalid");
    }
    event.kind = KIND;
    event.content = content;
    event.tags = context.tags(store);
    event.tags.extend(tags);
    Ok(())
}

#[cfg(test)]
#[path = "comment_write_test.rs"]
mod tests;
