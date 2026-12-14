//! NIP-52 calendar events (kinds 31922 and 31923) as bounded, checked values.
//! An event without a valid `d` or `start` has no schedule and is not a row.
//! The `d` follows the store's identity rule, the first `d` tag: it must carry
//! a non-empty value and any other `d` tag must repeat it, so the address a row
//! names is always the address the store keeps the event under.
//! An `end` that is malformed or not after `start` is dropped, not trusted.
use super::days::seconds;
pub use super::days::{civil, date};
use super::text::lines;
pub use super::text::{plain, web_url};
use crate::store::Event;
use lava89_protocol::is_pubkey;
use std::collections::HashSet;

pub const DATE: u64 = 31922;
pub const TIME: u64 = 31923;
/// Tags read from one event before giving up on the rest.
const TAGS: usize = 2048;
const TITLE: usize = 160;
const SUMMARY: usize = 400;
const DESCRIPTION: usize = 4000;
const LOCATIONS: usize = 4;
const LOCATION: usize = 300;
const HASHTAGS: usize = 8;
const LINKS: usize = 4;
/// Participants kept per event; the count covers every valid one read.
pub const PEOPLE: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Schedule {
    /// Days since 1970-01-01; `end` is exclusive and after `start`.
    Date { start: i64, end: Option<i64> },
    /// Unix seconds; `end` is exclusive and after `start`.
    Time {
        start: u64,
        end: Option<u64>,
        start_tz: Option<String>,
        end_tz: Option<String>,
    },
}
impl Schedule {
    /// Seconds of the first instant, UTC midnight for a date: the engine's order.
    pub fn order(&self) -> i64 {
        match self {
            Self::Date { start, .. } => start.saturating_mul(86_400),
            Self::Time { start, .. } => *start as i64,
        }
    }
}
pub struct Location {
    pub text: String,
    pub url: Option<String>,
}
pub struct Person {
    pub pubkey: String,
    pub role: Option<String>,
}
pub struct CalendarEvent {
    pub event: Event,
    pub address: String,
    pub identifier: String,
    pub title: Option<String>,
    pub summary: Option<String>,
    pub description: Option<String>,
    pub schedule: Schedule,
    pub locations: Vec<Location>,
    pub geohash: Option<String>,
    pub image: Option<String>,
    pub hashtags: Vec<String>,
    pub links: Vec<String>,
    pub people: Vec<Person>,
    pub people_total: usize,
}

fn tags<'a>(event: &'a Event, name: &'a str) -> impl Iterator<Item = &'a [String]> + 'a {
    event
        .tags
        .iter()
        .take(TAGS)
        .filter(move |t| t.first().is_some_and(|n| n == name))
        .map(Vec::as_slice)
}
/// The identifier by the store's rule (`store::weighted::identifier`), or None
/// when it is missing, empty, too long or contradicted by another `d` tag.
fn identifier(event: &Event) -> Option<&str> {
    let mut ds = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "d"));
    let first = ds
        .next()?
        .get(1)
        .filter(|d| !d.is_empty() && d.len() <= super::rsvp::IDENTIFIER)?;
    ds.all(|t| t.get(1) == Some(first))
        .then_some(first.as_str())
}
fn first<'a>(event: &'a Event, name: &'a str) -> Option<&'a str> {
    tags(event, name).find_map(|t| t.get(1)).map(String::as_str)
}
/// An IANA-shaped zone name; the interface still checks it before use.
fn zone(value: Option<&str>) -> Option<String> {
    value
        .filter(|z| (1..=64).contains(&z.len()))
        .filter(|z| {
            z.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/_-+".contains(&c))
        })
        .map(str::to_owned)
}
fn schedule(event: &Event) -> Option<Schedule> {
    let start = first(event, "start")?.trim();
    let end = first(event, "end").map(str::trim);
    match event.kind {
        DATE => {
            let start = date(start)?;
            let end = end.and_then(date).filter(|e| *e > start);
            Some(Schedule::Date { start, end })
        }
        TIME => {
            let start = seconds(start)?;
            let end = end.and_then(seconds).filter(|e| *e > start);
            let start_tz = zone(first(event, "start_tzid"));
            let end_tz = zone(first(event, "end_tzid")).filter(|z| Some(z) != start_tz.as_ref());
            Some(Schedule::Time {
                start,
                end,
                end_tz: end_tz.filter(|_| end.is_some()),
                start_tz,
            })
        }
        _ => None,
    }
}
fn geohash(value: Option<&str>) -> Option<String> {
    let g = value?.trim().to_ascii_lowercase();
    let ok = (1..=12).contains(&g.len())
        && g.bytes()
            .all(|c| b"0123456789bcdefghjkmnpqrstuvwxyz".contains(&c));
    ok.then_some(g)
}

pub fn parse(event: Event) -> Option<CalendarEvent> {
    parse_without(event, &HashSet::new())
}
/// `parse`, leaving `muted` participants out before the list is capped and
/// counted, so they neither take a place nor add to the total.
pub fn parse_without(event: Event, muted: &HashSet<String>) -> Option<CalendarEvent> {
    if !matches!(event.kind, DATE | TIME) {
        return None;
    }
    let identifier = identifier(&event)?.to_owned();
    let schedule = schedule(&event)?;
    let mut seen = HashSet::new();
    let mut people = Vec::new();
    for t in tags(&event, "p") {
        let Some(key) = t.get(1).filter(|k| is_pubkey(k) && !muted.contains(*k)) else {
            continue;
        };
        if seen.insert(key.clone()) && people.len() < PEOPLE {
            let role = t.get(3).and_then(|r| plain(r, 40));
            people.push(Person {
                pubkey: key.clone(),
                role,
            });
        }
    }
    let mut hashtags: Vec<String> = Vec::new();
    for t in tags(&event, "t").filter_map(|t| t.get(1)) {
        let tag = plain(t.trim_start_matches('#'), 40).filter(|t| !t.contains(' '));
        if let Some(tag) = tag.filter(|t| !hashtags.iter().any(|h| h.eq_ignore_ascii_case(t))) {
            hashtags.push(tag);
        }
    }
    hashtags.truncate(HASHTAGS);
    let mut links: Vec<String> = tags(&event, "r")
        .filter_map(|t| t.get(1))
        .filter_map(|r| web_url(r))
        .collect();
    links.dedup();
    links.truncate(LINKS);
    Some(CalendarEvent {
        address: format!("{}:{}:{identifier}", event.kind, event.pubkey),
        title: first(&event, "title")
            .and_then(|t| plain(t, TITLE))
            .or_else(|| first(&event, "name").and_then(|t| plain(t, TITLE))),
        summary: first(&event, "summary").and_then(|s| plain(s, SUMMARY)),
        description: lines(&event.content, DESCRIPTION),
        locations: tags(&event, "location")
            .filter_map(|t| t.get(1))
            .filter_map(|l| plain(l, LOCATION))
            .take(LOCATIONS)
            .map(|text| Location {
                url: web_url(&text),
                text,
            })
            .collect(),
        geohash: geohash(first(&event, "g")),
        image: super::super::emoji_home::metadata(&event, "image", 2048),
        people_total: seen.len(),
        identifier,
        schedule,
        hashtags,
        links,
        people,
        event,
    })
}
