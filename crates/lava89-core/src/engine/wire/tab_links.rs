//! Portable public view state. Never deserialize arbitrary saved workspace state.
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

fn put(map: &mut Map<String, Value>, key: &str, value: impl Into<Value>) {
    map.insert(key.into(), value.into());
}

pub(super) fn check(reference: &str) -> Option<String> {
    if reference.len() > LIMIT || !reference.starts_with("/t/") || reference.contains('#') {
        return None;
    }
    let (path, query) = reference.split_once('?').unwrap_or((reference, ""));
    let kind = path.strip_prefix("/t/")?;
    let filtered = matches!(
        kind,
        "global" | "their-home" | "hashtag" | "search" | "relay"
    );
    let required = match kind {
        "global" | "search" => None,
        "their-home" | "following" | "followers" => Some("person"),
        "hashtag" => Some("tag"),
        "relay" => Some("relay"),
        "channel" => Some("id"),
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
        if key != "from" && !seen.insert(key.to_owned()) {
            if Some(key) == required {
                return None;
            }
            unsupported = true;
            continue;
        }
        if Some(key) == required {
            match key {
                "person" if lava89_protocol::is_pubkey(value) => put(&mut state, "pubkey", value),
                "id" if lava89_protocol::is_event_id(value) => put(&mut state, "id", value),
                "tag" if text(value, 512) && !value.contains(char::is_whitespace) => {
                    put(&mut state, "tag", value)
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
        if !filtered {
            unsupported = true;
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
            "start" | "end" if date(value) => put(&mut filter, key, value),
            "from" if text(value, 256) && people.len() < 32 => {
                if !people.iter().any(|p| p == value) {
                    people.push(value.to_owned());
                }
            }
            _ => unsupported = true,
        }
    }
    if required.is_some() && !target {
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
mod tests {
    use super::*;
    fn parse(path: &str) -> Value {
        serde_json::from_str(&check(path).expect("valid public tab")).expect("JSON")
    }
    #[test]
    fn public_fields_only() {
        let link = parse(
            "/t/hashtag?tag=nostr&q=hi+there&media=only&replies=0&from=alice&from=bob&start=2024-02-29",
        );
        assert_eq!(link["kind"], "hashtag");
        assert_eq!(link["state"]["tag"], "nostr");
        assert_eq!(
            link["state"]["filter"],
            json!({
                "text":"hi there","media":"only","replies":false,"people":["alice","bob"],"start":"2024-02-29","open":true
            })
        );
        let link = parse("/t/global?media=future&start=2025-02-29&draft=secret&reposts=0");
        assert_eq!(
            link["state"],
            json!({"unsupportedFilters":true,"filter":{"reposts":false,"open":true}})
        );
        assert_eq!(
            parse("/t/search?q=%E6%97%A5%E6%9C%AC")["state"]["text"],
            "日本"
        );
        assert_eq!(parse("/t/global")["state"], json!({}));
    }
    #[test]
    fn rejects_invalid_targets_and_private_views() {
        for path in [
            "/t/home",
            "/t/wallet",
            "/t/messages",
            "/t/their-home?person=bad",
            "/t/hashtag",
            "/t/hashtag?tag=a&tag=b",
            "/t/relay?relay=wss%3A%2F%2Fu%3Ap%40example.com",
            "/t/relay?relay=https%3A%2F%2Fexample.com",
            "/t/relay?relay=wss%3A%2F%2Fexample.com%3Ftoken%3Dsecret",
        ] {
            assert!(check(path).is_none(), "{path}");
        }
        let key = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
        assert_eq!(
            parse(&format!("/t/their-home?person={key}"))["state"]["pubkey"],
            key
        );
        assert_eq!(
            parse("/t/relay?relay=wss%3A%2F%2Frelay.example")["state"]["relay"],
            "wss://relay.example/"
        );
        assert!(check(&format!("/t/global?q={}", "a".repeat(LIMIT))).is_none());
    }
}
