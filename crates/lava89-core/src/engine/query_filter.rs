use super::{
    protocol::{Query, Source},
    query::{followed_articles, profile_posts},
};
use crate::{
    kinds::{Feed, PUBLIC_LIST_KINDS, feed_kinds},
    store::Store,
};
use lava89_protocol::NostrFilter;
pub fn filter(store: &Store, q: &Query) -> NostrFilter {
    planned_filter(store, q, false)
}

pub(super) fn local_filter(store: &Store, q: &Query) -> NostrFilter {
    planned_filter(store, q, true)
}

fn planned_filter(store: &Store, q: &Query, local: bool) -> NostrFilter {
    if let Some(f) = super::profile_more::filter(q) {
        return f;
    }
    if let Some(f) = super::live::filter(q) {
        return f;
    }
    if let Some(f) = super::zap_flow::filter(store, q) {
        return f;
    }
    if let Some(f) = super::calendar_events::filter(store, q) {
        return f;
    }
    if let Some(f) = super::badges::filter(store, q) {
        return f;
    }
    if let Some(f) = super::follow_packs::filter(store, q) {
        return f;
    }
    let mut f = NostrFilter {
        kinds: Some(feed_kinds(Feed::Timeline)),
        limit: Some(200),
        authors: super::rich::authors(store, q),
        since: q.filters.since,
        until: q.filters.until,
        ..Default::default()
    };
    if matches!(q.source, Source::Global | Source::Search | Source::Hashtag)
        && q.filters.show.as_deref() == Some("articles")
    {
        f.kinds = Some(vec![30023]);
    }
    let target = q.target.clone().unwrap_or_default();
    match q.source {
        Source::Emoji if super::emoji::catalog_mode(q) => {
            return super::emoji::catalog_filter(store, q);
        }
        Source::Custom => f.kinds = Some(vec![]),
        Source::CustomFeeds => return super::custom_feed::catalog::filter(q),
        Source::Channels => {
            f.kinds = Some(feed_kinds(Feed::Channels));
            f.since = None;
            f.until = None;
            f.authors = None;
            f.ids = q.target.clone().map(|id| vec![id]);
        }
        Source::Channel => {
            f.kinds = Some(feed_kinds(Feed::Channel));
            f.tags.insert("e".into(), vec![target]);
        }
        Source::People => {
            f.kinds = Some(feed_kinds(Feed::People));
            f.limit = Some(32);
        }
        Source::TheirHome | Source::Home => {
            let articles = followed_articles(q);
            if articles {
                f.kinds = Some(vec![30023]);
            }
            f.authors = Some(super::action_window::projection::home_authors(
                store, q, local, articles,
            ));
        }
        Source::Pins => return super::pins::filter(&target),
        Source::Profile => {
            f.authors = Some(vec![target]);
            f.kinds = Some(match q.filters.show.as_deref() {
                Some("reposts") => feed_kinds(Feed::ProfileReposts),
                Some("reactions") => feed_kinds(Feed::ProfileReactions),
                Some("articles") => super::query_predicates::article_kinds(q),
                Some("lists") => PUBLIC_LIST_KINDS.to_vec(),
                Some("all") => vec![],
                // A comment always answers something, so it is listed with a person's replies, not their posts.
                Some("replies" | "media") => vec![1, 1111, 30023],
                _ if profile_posts(q) && q.filters.reposts != Some(false) => {
                    feed_kinds(Feed::ProfilePosts)
                }
                _ => vec![1, 30023],
            });
            if q.filters.show.as_deref() == Some("all") {
                f.kinds = None;
            }
        }
        Source::Thread => {
            if let Some(address) = super::thread::address(&target) {
                return super::thread::address_filter(address);
            }
            f.kinds = Some(feed_kinds(Feed::ThreadReplies));
            f.tags.insert("e".into(), vec![target]);
        }
        Source::Notifications => {
            f.kinds = Some(feed_kinds(Feed::Notifications));
            f.tags
                .insert("p".into(), q.account.clone().into_iter().collect());
        }
        Source::Search => {
            f.search = q
                .filters
                .text
                .as_deref()
                .and_then(|t| t.split_whitespace().next())
                .map(str::to_owned)
                .or(q.target.clone())
        }
        Source::Hashtag => {
            f.tags.insert("t".into(), vec![target.to_lowercase()]);
        }
        Source::Followers => {
            f.kinds = Some(feed_kinds(Feed::Followers));
            f.tags.insert("p".into(), vec![target]);
        }
        Source::Following => {
            f.kinds = Some(feed_kinds(Feed::Following));
            f.authors = Some(vec![target]);
        }
        Source::Bookmarks | Source::Mutes | Source::List | Source::MediaServers | Source::Emoji => {
            f.kinds = Some(feed_kinds(match q.source {
                Source::Bookmarks => Feed::Bookmarks,
                Source::Mutes => Feed::Mutes,
                Source::MediaServers => Feed::MediaServers,
                Source::Emoji => Feed::Emoji,
                _ => Feed::List,
            }));
            f.authors = Some(q.account.clone().into_iter().collect());
            if q.source == Source::List
                && let Ok(address) = lava89_nips::address::Coordinate::parse(&target)
            {
                f.kinds = Some(vec![address.kind.into()]);
                f.authors = Some(vec![address.pubkey]);
                f.tags.insert("d".into(), vec![address.identifier]);
            }
        }
        _ => {}
    }
    f
}
