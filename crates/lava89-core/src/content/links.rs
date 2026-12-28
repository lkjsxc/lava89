use super::{Segment, decode_public};
use lava89_protocol::NostrEntity;
use url::{Position, Url};

const SUFFIX_LIMIT: usize = 32;

pub(super) fn nostr_segment(entity: &str) -> Option<Segment> {
    Some(match decode_public(entity)? {
        NostrEntity::Npub(pubkey) => Segment::Mention(pubkey),
        NostrEntity::Nprofile(pointer) => Segment::Mention(pointer.pubkey),
        NostrEntity::Note(id) => Segment::Quote {
            id,
            relays: vec![],
            reference: Some(entity.to_owned()),
        },
        NostrEntity::Nevent(pointer) => Segment::Quote {
            id: pointer.id,
            relays: pointer.relays.unwrap_or_default(),
            reference: Some(entity.to_owned()),
        },
        NostrEntity::Naddr(_) => Segment::Ref(entity.to_ascii_lowercase()),
        _ => return None,
    })
}

/// NIP-27 writes a quote as `nostr:nevent1…`, and only that form gets a q tag when lava89 posts. The bare string
/// stays as it was written; a bare person is still a mention.
pub(super) fn bare_segment(entity: &str) -> Option<Segment> {
    Some(match nostr_segment(entity)? {
        Segment::Quote { .. } | Segment::Ref(_) => Segment::Written(entity.to_owned()),
        person => person,
    })
}

fn url_parts(url: &str) -> Option<(&str, Option<&str>, Option<&str>)> {
    let (_, tail) = url.split_once("://")?;
    let suffix = &tail[tail.find(['/', '?', '#']).unwrap_or(tail.len())..];
    let (path_query, fragment) = suffix
        .split_once('#')
        .map_or((suffix, None), |(path, fragment)| (path, Some(fragment)));
    let (path, query) = path_query
        .split_once('?')
        .map_or((path_query, None), |(path, query)| (path, Some(query)));
    Some((path, query, fragment))
}

fn web_url(url: &str) -> Option<Url> {
    let parsed = Url::parse(url).ok()?;
    (matches!(parsed.scheme(), "http" | "https") && parsed.has_host()).then_some(parsed)
}

pub(crate) fn web_reference(url: &str) -> Option<Segment> {
    let (path, _, _) = url_parts(url)?;
    let segment = path.split('/').find_map(nostr_segment)?;
    web_url(url)?;
    Some(segment)
}

fn tracking_parameter(pair: &str, x_or_twitter: bool) -> bool {
    let key = pair.split_once('=').map_or(pair, |(key, _)| key);
    let Some((key, _)) = url::form_urlencoded::parse(key.as_bytes()).next() else {
        return false;
    };
    let key = key.to_ascii_lowercase();
    key.starts_with("utm_")
        || matches!(
            key.as_str(),
            "fbclid" | "gclid" | "igsh" | "igshid" | "si" | "ref_src"
        )
        || x_or_twitter && matches!(key.as_str(), "s" | "t")
}

fn escaped_byte(bytes: &[u8]) -> Option<u8> {
    let [b'%', high, low, ..] = bytes else {
        return None;
    };
    Some((char::from(*high).to_digit(16)? * 16 + char::from(*low).to_digit(16)?) as u8)
}

fn decoded_char(bytes: &[u8], first: u8) -> Option<(char, usize)> {
    let len = match first {
        0x00..=0x7F => 1,
        0xC2..=0xDF => 2,
        0xE0..=0xEF => 3,
        0xF0..=0xF4 => 4,
        _ => return None,
    };
    let mut utf8 = [first; 4];
    for (i, byte) in utf8[..len].iter_mut().enumerate().skip(1) {
        *byte = escaped_byte(bytes.get(i * 3..)?)?;
    }
    let ch = std::str::from_utf8(&utf8[..len]).ok()?.chars().next()?;
    Some((ch, len * 3))
}

fn push_short_suffix(label: &mut String, mut suffix: &str) {
    let mut count = 0;
    let mut truncation = label.len();
    while let Some(raw) = suffix.chars().next() {
        let (used, width) = if let Some(first) = escaped_byte(suffix.as_bytes()) {
            match decoded_char(suffix.as_bytes(), first) {
                Some((ch, used))
                    if !ch.is_whitespace() && !ch.is_control() && !"/?#&=%+".contains(ch) =>
                {
                    label.push(ch);
                    (used, 1)
                }
                _ => {
                    label.push_str(&suffix[..3]);
                    (3, 3)
                }
            }
        } else {
            label.push(raw);
            (raw.len_utf8(), 1)
        };
        count += width;
        if count > SUFFIX_LIMIT {
            label.truncate(truncation);
            label.push('…');
            break;
        }
        if count < SUFFIX_LIMIT {
            truncation = label.len();
        }
        suffix = &suffix[used..];
    }
}

/// A display label for a bare web URL. The wire retains the original URL separately.
pub(crate) fn link_label(url: &str) -> String {
    let Some((parsed, (path, query, fragment))) = web_url(url).zip(url_parts(url)) else {
        return url.to_owned();
    };
    let authority = &parsed[Position::BeforeHost..Position::AfterPort];
    let mut label = authority
        .strip_prefix("www.")
        .filter(|host| !host.is_empty())
        .unwrap_or(authority)
        .to_owned();
    let x_or_twitter = matches!(
        parsed.host_str(),
        Some("x.com" | "www.x.com" | "twitter.com" | "www.twitter.com")
    );
    let mut suffix = path.strip_suffix('/').unwrap_or(path).to_owned();
    if let Some(query) = query {
        for (i, pair) in query
            .split('&')
            .filter(|pair| !pair.is_empty() && !tracking_parameter(pair, x_or_twitter))
            .enumerate()
        {
            suffix.push(if i == 0 { '?' } else { '&' });
            suffix.push_str(pair);
        }
    }
    if let Some(fragment) = fragment.filter(|fragment| !fragment.is_empty()) {
        suffix.push('#');
        suffix.push_str(fragment);
    }
    push_short_suffix(&mut label, &suffix);
    label
}

#[cfg(test)]
mod tests {
    use super::link_label;

    #[test]
    fn labels_keep_the_destination_visible_without_tracking_noise() {
        let cases = [
            (
                "https://ja.wikipedia.org/wiki/%E6%97%A5%E6%9C%AC%E8%AA%9E",
                "ja.wikipedia.org/wiki/日本語",
            ),
            (
                "https://www.youtube.com/watch?v=abcdefghijk&si=xyz",
                "youtube.com/watch?v=abcdefghijk",
            ),
            (
                "https://youtu.be/abcdefghijk?si=xyz",
                "youtu.be/abcdefghijk",
            ),
            ("https://x.com/u/status/1?s=20&t=x", "x.com/u/status/1"),
            (
                "https://twitter.com/u/status/1?s=20&t=x",
                "twitter.com/u/status/1",
            ),
            (
                "https://github.com/a/abcdefghijklmnopqrstuvwxyz0123456789/anything",
                "github.com/a/abcdefghijklmnopqrstuvwxyz01…",
            ),
            (
                "https://example.com/?utm_source=x&fbclid=y&gclid=z&igsh=a&igshid=b&ref_src=c#",
                "example.com",
            ),
            (
                "https://example.com/a/?s=1&t=2&%75tm_source=x#%E6%97%A5",
                "example.com/a?s=1&t=2#日",
            ),
            ("https://example.com/?#", "example.com"),
            ("https://localhost:8080/a/", "localhost:8080/a"),
        ];
        for (url, expected) in cases {
            assert_eq!(link_label(url), expected, "{url}");
        }
    }

    #[test]
    fn preserved_escapes_are_atomic_and_malformed_utf8_stays_visible() {
        assert_eq!(
            link_label("https://a.com/%2F%3F%23%26%3D%25%2B%20%01%C3"),
            "a.com/%2F%3F%23%26%3D%25%2B%20%01%C3"
        );
        assert_eq!(
            link_label("https://a.com/%E3%81%41%FF%41%E3%81%82"),
            "a.com/%E3%81A%FFAあ"
        );
        let path = "a".repeat(29);
        assert_eq!(
            link_label(&format!("https://a.com/{path}%2Fz")),
            format!("a.com/{path}…")
        );
        let path = "%E6%97%A5".repeat(32);
        assert_eq!(
            link_label(&format!("https://a.com/{path}")),
            format!("a.com/{}…", "日".repeat(30))
        );
        let path = "a".repeat(28);
        assert_eq!(
            link_label(&format!("https://a.com/{path}%2F")),
            format!("a.com/{path}%2F")
        );
    }
}
