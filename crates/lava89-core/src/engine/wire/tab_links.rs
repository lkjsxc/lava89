//! Portable public view state. Never deserialize arbitrary saved workspace state.
use lava89_protocol::{NostrEntity, decode_nip19};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

const LIMIT: usize = 8192;

fn text(value: &str, limit: usize) -> bool {
    !value.is_empty() && value.len() <= limit && !value.chars().any(char::is_control)
}

fn date(value: &str) -> bool {
    let b = value.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let number = |s: &[u8]| std::str::from_utf8(s).ok()?.parse::<u32>().ok();
    let (Some(y), Some(m), Some(d)) = (number(&b[..4]), number(&b[5..7]), number(&b[8..])) else {
        return false;
    };
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        _ => 0,
    };
    y >= 100
        && d >= 1
        && d <= days
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

fn period(value: &str) -> Option<Value> {
    if date(value) {
        Some(json!(value))
    } else if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
        value
            .parse::<u64>()
            .ok()
            .filter(|n| *n <= 253_402_300_799)
            .map(|n| json!(n))
    } else {
        None
    }
}

fn own(kind: &str) -> bool {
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
            | "compose"
            | "write"
            | "articles"
            | "media"
            | "relays"
            | "stats"
            | "docs"
            | "emojis"
            | "channels"
            | "napplets"
    )
}

fn pointer(kind: &str, value: &str) -> bool {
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
        _ => false,
    }
}

fn put(map: &mut Map<String, Value>, key: &str, value: impl Into<Value>) {
    map.insert(key.into(), value.into());
}

pub(super) fn check(reference: &str) -> Option<String> {
    if reference.len() > LIMIT || !reference.starts_with("/t/") || reference.contains('#') {
        return None;
    }
    let (path, query) = reference.split_once('?').unwrap_or((reference, ""));
    let kind = path.strip_prefix("/t/")?;
    if own(kind) {
        // Ignore all query parameters; recipient-local views never accept sender state.
        return Some(json!({"kind":kind,"state":{}}).to_string());
    }
    let filtered = matches!(
        kind,
        "global" | "their-home" | "hashtag" | "search" | "relay" | "custom"
    );
    let required: &[&str] = match kind {
        "global" | "search" => &[],
        "their-home" | "following" | "followers" => &["person", "ref"],
        "hashtag" => &["tag"],
        "relay" => &["relay"],
        "channel" => &["id"],
        "profile" => &["person", "ref"],
        "thread" => &["id", "ref"],
        "custom" => &["ref"],
        "napplet" => &["bundle"],
        _ => return None,
    };
    let mut state = Map::new();
    let mut filter = Map::new();
    let mut people = Vec::new();
    let mut seen = HashSet::new();
    let mut target = false;
    let mut unsupported = false;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        let (key, value) = (key.as_ref(), value.as_ref());
        if key != "author" && !seen.insert(key.to_owned()) {
            if required.contains(&key) {
                return None;
            }
            unsupported = true;
            continue;
        }
        if required.contains(&key) {
            if target {
                return None;
            }
            match key {
                "person" if lava89_protocol::is_pubkey(value) => put(&mut state, "pubkey", value),
                "id" if lava89_protocol::is_event_id(value) => put(&mut state, "id", value),
                "tag" if text(value, 512) && !value.contains(char::is_whitespace) => {
                    put(&mut state, "tag", value)
                }
                "ref" if pointer(kind, value) => put(&mut state, "ref", value),
                "bundle" if matches!(value, "clock" | "tag-board" | "daily-note") => {
                    put(&mut state, "id", value)
                }
                "relay" => put(
                    &mut state,
                    "relay",
                    crate::engine::settings::strict_relay(value)?,
                ),
                _ => return None,
            }
            target = true;
            continue;
        }
        if key == "at" && kind == "their-home" {
            let at = value
                .parse::<u64>()
                .ok()
                .filter(|n| *n <= 253_402_300_799_999)?;
            put(&mut state, "at", at);
            continue;
        }
        if key == "show" && kind == "profile" {
            if matches!(
                value,
                "posts"
                    | "replies"
                    | "reposts"
                    | "reactions"
                    | "media"
                    | "articles"
                    | "lists"
                    | "all"
            ) {
                put(&mut state, "show", value);
            }
            continue;
        }
        if !filtered {
            continue;
        }
        match key {
            "q" if text(value, 2048) => {
                if kind == "search" {
                    put(&mut state, "text", value);
                } else {
                    put(&mut filter, "text", value);
                }
            }
            "replies" | "reposts" if value == "0" || value == "1" => {
                put(&mut filter, key, value == "1")
            }
            "media" if matches!(value, "only" | "none") => put(&mut filter, key, value),
            "from" | "to" => match period(value) {
                Some(edge) => put(
                    &mut filter,
                    if key == "from" { "start" } else { "end" },
                    edge,
                ),
                None => unsupported = true,
            },
            "author" if text(value, 256) && people.len() < 32 => {
                if !people.iter().any(|p| p == value) {
                    people.push(value.to_owned());
                }
            }
            _ => unsupported = true,
        }
    }
    if !required.is_empty() && !target {
        return None;
    }
    if !people.is_empty() {
        put(&mut filter, "people", json!(people));
    }
    if !filter.is_empty() {
        // Show the selected controls, without restoring a saved local expansion preference.
        put(&mut filter, "open", true);
        put(&mut state, "filter", Value::Object(filter));
    }
    if unsupported {
        put(&mut state, "unsupportedFilters", true);
    }
    Some(json!({"kind":kind,"state":state}).to_string())
}

#[cfg(test)]
#[path = "tab_links_test.rs"]
mod tests;
