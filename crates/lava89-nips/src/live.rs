//! NIP-53 live activities: kind 30311 streams and their kind 1311 chat.
//! Pure tag reading; no clock. Freshness policy belongs to the caller.
use crate::{address::Coordinate, event::Tag, keys, unhex};
use sha2::{Digest, Sha256};
/// Addressable live activity (a stream, a space, a meeting).
pub const ACTIVITY: u16 = 30311;
/// Live chat message pointing at an activity with an `a` tag.
pub const CHAT: u16 = 1311;
/// Most participants kept from one activity; large rooms list many more.
pub const PARTICIPANTS: usize = 64;
/// Most hashtags kept.
pub const TOPICS: usize = 8;
const TEXT: usize = 2000;
/// What the activity says about itself, not whether it is really on air.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// Scheduled, not started.
    Planned,
    /// Claims to be on air now.
    Live,
    /// Finished.
    Ended,
    /// Missing or not one of the three NIP-53 words.
    Unknown,
}
impl Status {
    /// The NIP-53 word, or `unknown`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::Live => "live",
            Self::Ended => "ended",
            Self::Unknown => "unknown",
        }
    }
}
/// One `p` tag: a person taking part, with an optional role such as Host or Speaker.
/// The publisher writes these; they are its claims until `proof` verifies (NIP-53).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Participant {
    /// Lowercase hex key.
    pub pubkey: String,
    /// The role as written, at most 32 characters; empty when none.
    pub role: String,
    /// The fifth `p` field when it is 128 hex characters: the participant's signature over
    /// SHA-256 of the activity coordinate. Unchecked here; see [`Participant::proven`].
    pub proof: Option<String>,
}
impl Participant {
    /// NIP-53 roles are free text; `Host` is the one with a defined meaning.
    pub fn is_host(&self) -> bool {
        self.role.eq_ignore_ascii_case("host")
    }
    /// Whether this participant signed `coordinate` (`30311:<publisher>:<d>`), so the
    /// publisher's naming is confirmed by the named key and not only asserted.
    pub fn proven(&self, coordinate: &str) -> bool {
        let (Some(proof), Ok(key)) = (self.proof.as_deref(), unhex::<32>(&self.pubkey)) else {
            return false;
        };
        let Ok(signature) = unhex::<64>(proof) else {
            return false;
        };
        let digest: [u8; 32] = Sha256::digest(coordinate.as_bytes()).into();
        keys::verify(&key, &digest, &signature).is_ok()
    }
}
/// The fields of a kind 30311 event a client draws. URLs are `https:` only.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Activity {
    /// The `d` identifier.
    pub identifier: String,
    /// Title, trimmed and bounded.
    pub title: String,
    /// Summary, trimmed and bounded.
    pub summary: String,
    /// Preview image.
    pub image: Option<String>,
    /// Playback URLs in tag order (often HLS `.m3u8`).
    pub streaming: Vec<String>,
    /// Recording of a finished activity.
    pub recording: Option<String>,
    /// Stated status.
    pub status: Option<Status>,
    /// Unix seconds.
    pub starts: Option<u64>,
    /// Unix seconds.
    pub ends: Option<u64>,
    /// `current_participants`, as stated by the publisher.
    pub current: Option<u64>,
    /// `total_participants`, as stated by the publisher.
    pub total: Option<u64>,
    /// Valid `p` tags, deduplicated by key, at most [`PARTICIPANTS`].
    pub participants: Vec<Participant>,
    /// Lowercase `t` tags, deduplicated, at most [`TOPICS`].
    pub topics: Vec<String>,
    /// `relays` tag entries that are `wss:` URLs.
    pub relays: Vec<String>,
}
impl Activity {
    /// Stated status; a missing tag reads as unknown.
    pub fn status(&self) -> Status {
        self.status.unwrap_or(Status::Unknown)
    }
    /// The first participant marked Host: what the publisher claims, not proven.
    pub fn host(&self) -> Option<&Participant> {
        self.participants.iter().find(|p| p.is_host())
    }
}
fn first<'a>(tags: &'a [Tag], name: &str) -> Option<&'a str> {
    tags.iter()
        .find(|t| t.first().is_some_and(|n| n == name))
        .and_then(|t| t.get(1))
        .map(String::as_str)
}
fn text(value: Option<&str>) -> String {
    value.unwrap_or("").trim().chars().take(TEXT).collect()
}
fn number(value: Option<&str>) -> Option<u64> {
    value?.trim().parse().ok()
}
/// An absolute `https:` URL without credentials, spaces or control characters. Whether its
/// host may be fetched is the caller's media policy (private addresses pass here).
pub fn https(value: &str) -> Option<String> {
    let value = value.trim();
    let parsed = url::Url::parse(value).ok()?;
    (parsed.scheme() == "https"
        && parsed.host_str().is_some_and(|h| !h.is_empty())
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && !value.chars().any(|c| c.is_whitespace() || c.is_control()))
    .then(|| parsed.to_string())
}
/// Read a kind 30311 event's tags. Returns None without a `d` tag.
pub fn parse(tags: &[Tag]) -> Option<Activity> {
    let identifier = first(tags, "d")?.to_owned();
    let mut a = Activity {
        identifier,
        title: text(first(tags, "title")),
        summary: text(first(tags, "summary")),
        image: first(tags, "image").and_then(https),
        recording: first(tags, "recording").and_then(https),
        starts: number(first(tags, "starts")),
        ends: number(first(tags, "ends")),
        current: number(first(tags, "current_participants")),
        total: number(first(tags, "total_participants")),
        status: first(tags, "status").map(|s| match s.trim().to_ascii_lowercase().as_str() {
            "planned" => Status::Planned,
            "live" => Status::Live,
            "ended" => Status::Ended,
            _ => Status::Unknown,
        }),
        ..Default::default()
    };
    for t in tags {
        let (Some(name), Some(value)) = (t.first(), t.get(1)) else {
            continue;
        };
        match name.as_str() {
            "streaming" if a.streaming.len() < 4 => a.streaming.extend(https(value)),
            "p" if a.participants.len() < PARTICIPANTS
                && unhex::<32>(value).is_ok()
                && !a
                    .participants
                    .iter()
                    .any(|p| p.pubkey.eq_ignore_ascii_case(value)) =>
            {
                a.participants.push(Participant {
                    pubkey: value.to_ascii_lowercase(),
                    role: t.get(3).map_or("", |r| r.trim()).chars().take(32).collect(),
                    proof: t
                        .get(4)
                        .filter(|p| p.len() == 128 && unhex::<64>(p).is_ok())
                        .map(|p| p.to_ascii_lowercase()),
                })
            }
            "t" if a.topics.len() < TOPICS => {
                let topic = value.trim().trim_start_matches('#').to_lowercase();
                if !topic.is_empty() && topic.chars().count() <= 48 && !a.topics.contains(&topic) {
                    a.topics.push(topic);
                }
            }
            "relays" => a.relays.extend(
                t[1..]
                    .iter()
                    .filter(|r| r.starts_with("wss://"))
                    .take(8usize.saturating_sub(a.relays.len()))
                    .cloned(),
            ),
            _ => {}
        }
    }
    Some(a)
}
/// A kind 30311 coordinate in one spelling (lowercase key), or None for anything else.
pub fn canonical(value: &str) -> Option<String> {
    let c = Coordinate::parse(value)
        .ok()
        .filter(|c| c.kind == ACTIVITY)?;
    Some(format!(
        "{ACTIVITY}:{}:{}",
        c.pubkey.to_ascii_lowercase(),
        c.identifier
    ))
}

/// The activity a kind 1311 message belongs to, in [`canonical`] spelling. Only `a` tags that
/// are valid kind 30311 coordinates count. Those marked `root` decide when present; otherwise
/// all valid ones. They must name one activity: a message pointing at two is in neither room.
/// Shared by the store's room index, the stream projection and outgoing tags.
pub fn chat_activity(tags: &[Tag]) -> Option<String> {
    let valid = || {
        tags.iter()
            .filter(|t| t.first().is_some_and(|n| n == "a"))
            .filter_map(|t| Some((canonical(t.get(1)?)?, t.get(3).is_some_and(|m| m == "root"))))
    };
    let root = valid().any(|(_, root)| root);
    let mut named = valid().filter(|(_, r)| *r || !root).map(|(c, _)| c);
    let first = named.next()?;
    named.all(|c| c == first).then_some(first)
}

/// Tags for a new chat message: the activity as root, with a relay hint when one is known.
pub fn chat_tags(coordinate: &str, relay: Option<&str>) -> Vec<Tag> {
    vec![vec![
        "a".into(),
        coordinate.into(),
        relay.unwrap_or("").into(),
        "root".into(),
    ]]
}

/// Count distinct valid keys outside the host, even beyond the role projection.
/// Borrow only the current event's tags. No extra participant records survive.
pub fn other_participants(tags: &[Tag], host: &str) -> usize {
    let mut keys: Vec<_> = tags
        .iter()
        .filter(|t| t.first().is_some_and(|name| name == "p"))
        .filter_map(|t| t.get(1))
        .filter(|key| key.as_str() != host && unhex::<32>(key).is_ok())
        .collect();
    keys.sort_unstable();
    keys.dedup();
    keys.len()
}

#[cfg(test)]
#[path = "live_test.rs"]
mod tests;
