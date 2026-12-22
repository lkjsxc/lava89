//! Which tabs a link may name, and which public references each one shows.
use lava89_protocol::{NostrEntity, decode_nip19};

pub(super) fn own(kind: &str) -> bool {
    matches!(
        kind,
        "activity"
            | "notifications"
            | "bookmarks"
            | "messages"
            | "old-messages"
            | "wallet"
            | "profile-edit"
            | "settings"
            | "account"
            | "login"
            | "welcome"
            | "compose"
            | "write"
            | "articles"
            | "media"
            | "relays"
            | "stats"
            | "docs"
            | "emojis"
            | "channels"
            | "live"
            | "napplets"
            | "zaps"
            | "trending"
            | "my-activity"
            | "follow-packs"
            | "follow-care"
            | "check"
            | "calendar"
            | "badges"
    )
}

pub(super) fn pointer(kind: &str, value: &str) -> bool {
    match (kind, decode_nip19(value)) {
        (
            "profile" | "their-home" | "following" | "followers",
            Some(NostrEntity::Npub(_) | NostrEntity::Nprofile(_)),
        ) => true,
        ("thread", Some(NostrEntity::Note(_))) => true,
        ("thread", Some(NostrEntity::Nevent(p))) => {
            p.kind.is_none_or(|k| crate::kinds::policy(k).openable)
        }
        ("thread" | "custom", Some(NostrEntity::Naddr(p))) => {
            let address = format!("{}:{}:{}", p.kind, p.pubkey, p.identifier);
            (if kind == "custom" {
                p.kind == 31890
            } else {
                crate::kinds::policy(p.kind).openable
            }) && lava89_nips::address::Coordinate::parse(&address).is_ok()
        }
        ("calendar-event" | "follow-pack", Some(NostrEntity::Naddr(p))) => {
            address(kind, &format!("{}:{}:{}", p.kind, p.pubkey, p.identifier))
        }
        _ => false,
    }
}

/// A `kind:pubkey:d` coordinate of the one kind of event this tab shows.
pub(super) fn address(kind: &str, value: &str) -> bool {
    let kinds: &[&str] = match kind {
        "stream" => &["30311"],
        "calendar-event" => &["31922", "31923"],
        "follow-pack" => &["39089"],
        _ => return false,
    };
    value.len() <= 1024
        && value
            .split_once(':')
            .is_some_and(|(k, _)| kinds.contains(&k))
        && lava89_nips::address::Coordinate::parse(value).is_ok()
}
