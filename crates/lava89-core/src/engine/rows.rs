//! Finished rows, with no browser effects. Verification claims require evidence.
#[path = "row_parts.rs"]
mod row_parts;
pub(crate) use super::petnames::author_for;
use super::row_media::media;
pub use super::row_model::*;
use crate::{
    content::{self, Segment as Part, references::Kind},
    store::Store,
};
use lava89_protocol::{NostrEvent, content_warning_reason, custom_emojis, reply_parent};
use std::collections::BTreeSet;
pub(super) fn event_emoji(event: &NostrEvent) -> Vec<(String, String)> {
    custom_emojis(event)
        .into_iter()
        .map(|emoji| (emoji.shortcode, emoji.url))
        .collect()
}

pub fn author(store: &Store, pubkey: &str) -> Author {
    let p = store.profile(pubkey);
    Author {
        pubkey: pubkey.into(),
        profile_id: store.replaceable(pubkey, 0).map(|e| e.id.clone()),
        name: p.as_ref().and_then(|p| p.label()).unwrap_or(pubkey).into(),
        profile_name: None,
        picture: p
            .as_ref()
            .map(|p| p.picture.clone())
            .filter(|s| !s.is_empty()),
        nip05: p
            .as_ref()
            .map(|p| p.nip05.clone())
            .filter(|s| !s.is_empty()),
        nip05_verified: store.nip05_verified(pubkey),
        name_segments: store
            .replaceable(pubkey, 0)
            .map(|e| {
                let name = p.as_ref().and_then(|p| p.label()).unwrap_or(pubkey);
                crate::reading::name_parts(name, &event_emoji(&e))
                    .into_iter()
                    .filter_map(|part| match part {
                        Part::Text(text) => Some(NameSegment::Text { text }),
                        Part::Emoji { code, url } => {
                            let (address, set) = super::emoji::details(store, &e, &code, &url);
                            Some(NameSegment::Emoji {
                                code,
                                url,
                                address,
                                set,
                            })
                        }
                        _ => None,
                    })
                    .collect()
            })
            .unwrap_or_else(|| {
                vec![NameSegment::Text {
                    text: pubkey.into(),
                }]
            }),
    }
}
pub fn row(store: &Store, event: &NostrEvent, account: Option<&str>, depth: usize) -> Row {
    row_with_lists(store, event, account, depth, &Default::default())
}
pub fn row_with_lists(
    store: &Store,
    event: &NostrEvent,
    account: Option<&str>,
    depth: usize,
    private: &super::settings::PrivateLists,
) -> Row {
    row_with_query(
        store,
        event,
        &super::protocol::Query {
            account: account.map(str::to_owned),
            ..Default::default()
        },
        depth,
        private,
    )
}
pub(super) fn row_with_query(
    store: &Store,
    event: &NostrEvent,
    query: &super::protocol::Query,
    depth: usize,
    private: &super::settings::PrivateLists,
) -> Row {
    let account = query.account.as_deref();
    let parts = row_parts::parts(event);
    let mut profiles = BTreeSet::new();
    let mut content: Vec<_> = parts
        .map(|p| match p {
            Part::Text(text) => Segment::Text { text },
            Part::Link(url) => Segment::Link { url },
            Part::Ref(bech32) => {
                let covered = match content::decode_public(&bech32) {
                    Some(lava89_protocol::NostrEntity::Naddr(pointer))
                        if Kind::address(&pointer) == Kind::Profile =>
                    {
                        profiles.insert(pointer.pubkey);
                        false
                    }
                    Some(lava89_protocol::NostrEntity::Naddr(pointer)) => {
                        content::references::coordinate(&pointer)
                            .and_then(|coordinate| store.addressed(&coordinate))
                            .is_some_and(|e| {
                                super::visibility::reason(store, query, &e, private).is_some()
                            })
                    }
                    _ => false,
                };
                Segment::Ref { bech32, covered }
            }
            Part::Written(text) => Segment::Written { text },
            Part::Hashtag(tag) => Segment::Hashtag { tag },
            Part::Mention(key) => Segment::Mention {
                author: author_for(store, &key, account),
            },
            Part::Emoji { code, url } => {
                let (address, set) = super::emoji::details(store, event, &code, &url);
                Segment::Emoji {
                    code,
                    url,
                    address,
                    set,
                }
            }
            Part::Quote { id, reference, .. } => Segment::Quote {
                row: if depth < 2 {
                    store
                        .get(&id)
                        .filter(|e| crate::kinds::policy(e.kind).openable)
                        .map(|e| {
                            let reason = super::visibility::reason(store, query, &e, private);
                            Box::new(match reason {
                                Some(reason) => super::visibility::covered_row(store, &e, reason),
                                None => row_with_query(store, &e, query, depth + 1, private),
                            })
                        })
                } else {
                    None
                },
                id,
                reference,
            },
            Part::Image(url) => media(event, url, "image"),
            Part::Video(url) => media(event, url, "video"),
            Part::Audio(url) => media(event, url, "audio"),
        })
        .collect();
    row_parts::append_profile_quotes(event, &mut content, profiles);
    let (_, repost_count, reaction_count) = store.counts(&event.id);
    // Count evidence is account-scoped; target read policy cannot change its totals.
    let count_query = super::protocol::Query {
        source: super::protocol::Source::Thread,
        account: account.map(str::to_owned),
        target: Some(event.id.clone()),
        ..Default::default()
    };
    // Direct replies only (owner Post 293288, 2026-12-16): depth 1 in the thread
    // graph is a NIP-10 reply/root parent or NIP-22 `e` parent equal to this note.
    let replies = super::thread::positions(store, &event.id)
        .into_iter()
        .filter(|(_, (role, depth))| *role == "reply" && *depth == 1)
        .filter_map(|(id, _)| store.get(&id))
        .filter(|reply| {
            super::query::hidden_with_lists(store, &count_query, reply, private).is_none()
        })
        .count();
    let reactions = super::emoji::reactions(store, &event.id, account);
    let mut own_repost = false;
    let shown = super::acts::reposts(store, &event.id).filter(|repost| {
        // A muted actor still owns their already-published repost action.
        own_repost |= Some(repost.pubkey.as_str()) == account;
        !super::query::muted_repost(store, query, repost, private)
    });
    let (reposts, reposted_at) = super::acts::reposters(store, shown, account);
    let own = Own {
        reposted: own_repost,
        bookmarked: super::settings::list_has(store, private, account, 10003, "e", &event.id),
        pinned: super::pins::contains(store, account, &event.id),
        muted: super::settings::list_has(store, private, account, 10000, "p", &event.pubkey),
    };
    Row {
        id: event.id.clone(),
        author: author_for(store, &event.pubkey, account),
        created_at: event.created_at,
        kind: event.kind,
        content,
        reply: crate::kinds::policy(event.kind)
            .thread_parent
            .then(|| reply_parent(event))
            .flatten()
            .filter(|id| {
                store.get(id).is_none_or(|e| {
                    crate::kinds::policy(e.kind).openable
                        && super::query_hidden::their_reason(store, query, &e).is_none()
                })
            })
            .map(|id| Context {
                author: store
                    .get(&id)
                    .map(|e| author_for(store, &e.pubkey, account)),
                id,
            }),
        reposts,
        reposted_at,
        window_reading_at: None,
        warning: content_warning_reason(event),
        counts: Counts {
            replies,
            reposts: repost_count,
            reactions: reaction_count,
            partial: false,
        },
        reactions,
        tally: super::polls::poll(event)
            .map(|poll| super::polls::tally(store, &event.id, &poll, account)),
        hidden_reason: None,
        own,
    }
}
pub fn list_has(store: &Store, account: Option<&str>, kind: u64, tag: &str, value: &str) -> bool {
    super::settings::list_has(store, &Default::default(), account, kind, tag, value)
}
