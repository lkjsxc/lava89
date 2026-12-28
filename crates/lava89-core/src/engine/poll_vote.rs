//! The reader's own vote on a NIP-88 poll (kind 1018). It is published like a reaction: the store keeps it, and the
//! poll counts it, only once a relay has accepted it. A vote is changed by voting again, never withdrawn.
use super::{polls, protocol::Action};
use crate::store::Store;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};

/// A vote for `options` of the poll `id`, as `prepare` reads it.
pub(super) fn action(id: String, options: Vec<String>) -> Action {
    let tag = |option| vec!["response".to_owned(), option];
    Action::Publish {
        kind: "poll-vote".into(),
        content: String::new(),
        target: Some(id),
        tags: options.into_iter().map(tag).collect(),
    }
}

/// Turn the asked `response` tags into a vote on `target`, dated after the reader's last one so that it wins.
pub(super) fn prepare(
    store: &Store,
    target: &NostrEvent,
    e: &mut UnsignedNostrEvent,
) -> Result<(), &'static str> {
    let poll = polls::poll(target).ok_or("rejected")?;
    let mut chosen: Vec<String> = Vec::new();
    for tag in &e.tags {
        let id = tag.get(1).ok_or("rejected")?;
        if !poll.options.iter().any(|(known, _)| known == id) {
            return Err("rejected");
        }
        if !chosen.contains(id) {
            chosen.push(id.clone());
        }
    }
    if chosen.is_empty() || (!poll.multiple && chosen.len() > 1) {
        return Err("rejected");
    }
    let last = store
        .referencing(&target.id)
        .into_iter()
        .filter(|vote| vote.kind == polls::VOTE && vote.pubkey == e.pubkey)
        // One dated past the end never counted, so it is not one to follow.
        .filter(|vote| poll.ends_at.is_none_or(|end| vote.created_at <= end))
        .map(|vote| vote.created_at)
        .max();
    if let Some(last) = last {
        e.created_at = e.created_at.max(last.checked_add(1).ok_or("rejected")?);
    }
    if poll.ends_at.is_some_and(|end| e.created_at > end) {
        return Err("poll-ended");
    }
    e.kind = polls::VOTE;
    e.content.clear();
    e.tags = vec![vec!["e".into(), target.id.clone()]];
    e.tags
        .extend(chosen.into_iter().map(|id| vec!["response".into(), id]));
    Ok(())
}
