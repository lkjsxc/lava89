//! A value skipped by a resource budget cannot prove complete empty membership.
use super::{MAX_CODE, MAX_IDENTIFIER, MAX_TAGS, MAX_URL};
use lava89_protocol::NostrEvent;

/// Use the same deduplicated look-ahead as the read planner, even when no set has arrived.
pub(in crate::engine) fn sets_limited(store: &crate::store::Store, account: Option<&str>) -> bool {
    account
        .and_then(|key| store.replaceable(key, 10030))
        .is_some_and(|list| super::references(&list).len() > super::MAX_SETS)
}

pub(super) fn limited(event: &NostrEvent) -> bool {
    event.tags.len() > MAX_TAGS
        || event
            .tags
            .iter()
            .take(MAX_TAGS)
            .any(|tag| match tag.first().map(String::as_str) {
                Some("emoji") => {
                    tag.get(1).is_some_and(|s| s.len() > MAX_CODE)
                        || tag.get(2).is_some_and(|s| s.len() > MAX_URL)
                }
                Some("a") if event.kind == 10030 => {
                    tag.get(1).is_some_and(|value| limited_reference(value))
                }
                _ => false,
            })
}

fn limited_reference(value: &str) -> bool {
    if value.len() <= 6 + 64 + 1 + MAX_IDENTIFIER {
        return false;
    }
    // Borrow only the coordinate header: do not allocate the over-budget identifier.
    let mut parts = value.splitn(3, ':');
    parts.next().and_then(|kind| kind.parse::<u16>().ok()) == Some(30030)
        && parts.next().is_some_and(lava89_protocol::is_pubkey)
        && parts
            .next()
            .is_some_and(|identifier| !identifier.is_empty())
}
