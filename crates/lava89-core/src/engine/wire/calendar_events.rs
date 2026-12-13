//! Project NIP-52 calendar events into finished rows; the interface never
//! parses one. A list row carries a short blurb; the row of a selected event
//! (`target`) adds the description, the participants and the RSVP tally.
use super::{Query, note};
use crate::engine::calendar_events::{self as cal, CalendarEvent, Schedule, parse, rsvp};
use crate::engine::{Engine, rows};
use lava89_protocol::{AddressPointer, encode_naddr};
use serde_json::{Value, json};

/// Relay hints carried in an event's naddr.
const HINTS: usize = 3;
/// Answering people listed on a selected event; the counts cover everyone.
const ANSWERS: usize = 200;
const BLURB: usize = 200;

fn schedule(s: &Schedule) -> Value {
    match s {
        Schedule::Date { start, end } => {
            let mut v = json!({"k": "date", "start": parse::civil(*start)});
            if let Some(end) = end {
                v["end"] = json!(parse::civil(*end));
            }
            v
        }
        Schedule::Time {
            start,
            end,
            start_tz,
            end_tz,
        } => {
            let mut v = json!({"k": "time", "start": start.saturating_mul(1000)});
            if let Some(end) = end {
                v["end"] = json!(end.saturating_mul(1000));
            }
            if let Some(tz) = start_tz {
                v["startTz"] = json!(tz);
            }
            if let Some(tz) = end_tz {
                v["endTz"] = json!(tz);
            }
            v
        }
    }
}

pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    let one = cal::target(&converted).is_some();
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    cal::select(&e.store, &converted, &e.private_lists)
        .unwrap_or_default()
        .into_iter()
        .map(|c| {
            let mut row = base(e, &c, &author, account);
            if one {
                detail(e, &converted, &c, &author, &mut row);
            } else if let Some(text) = c
                .summary
                .as_deref()
                .and_then(|s| parse::plain(s, BLURB))
                .or_else(|| {
                    let first = c
                        .description
                        .as_deref()?
                        .lines()
                        .find(|l| !l.trim().is_empty())?;
                    parse::plain(first, BLURB)
                })
            {
                row["blurb"] = json!(text);
            }
            row
        })
        .collect()
}

fn base(
    e: &Engine,
    c: &CalendarEvent,
    author: &dyn Fn(&str) -> Value,
    account: Option<&str>,
) -> Value {
    let relays: Vec<String> = e
        .store
        .seen_on(&c.event.id)
        .into_iter()
        .take(HINTS)
        .collect();
    let naddr = encode_naddr(&AddressPointer {
        identifier: c.identifier.clone(),
        pubkey: c.event.pubkey.clone(),
        kind: c.event.kind,
        relays: (!relays.is_empty()).then_some(relays),
    })
    .ok();
    let mut row = json!({
        "kind": "calendarEvent",
        "key": c.event.id,
        "address": c.address,
        "naddr": naddr,
        "author": author(&c.event.pubkey),
        "at": c.event.created_at.saturating_mul(1000),
        "schedule": schedule(&c.schedule),
        "people": c.people_total,
    });
    let mut set = |name: &str, value: Value| row[name] = value;
    if let Some(title) = &c.title {
        set("title", json!(title));
    }
    if !c.locations.is_empty() {
        let places: Vec<Value> = c
            .locations
            .iter()
            .map(|l| match &l.url {
                Some(url) => json!({"text": l.text, "url": url}),
                None => json!({"text": l.text}),
            })
            .collect();
        set("locations", json!(places));
    }
    if let Some((lat, lon)) = c.geohash.as_deref().and_then(cal::geo::center) {
        set("geo", json!({"lat": lat, "lon": lon}));
    }
    if let Some(url) = &c.image {
        set("image", json!(url));
    }
    if !c.hashtags.is_empty() {
        set("hashtags", json!(c.hashtags));
    }
    if account.is_some_and(|a| a == c.event.pubkey) {
        set("mine", json!(true));
    }
    row
}

fn detail(
    e: &Engine,
    q: &crate::engine::protocol::Query,
    c: &CalendarEvent,
    author: &dyn Fn(&str) -> Value,
    row: &mut Value,
) {
    if let Some(text) = &c.summary {
        row["summary"] = json!(text);
    }
    if let Some(text) = &c.description {
        row["description"] = json!(text);
    }
    if !c.links.is_empty() {
        row["links"] = json!(c.links);
    }
    let people: Vec<Value> = c
        .people
        .iter()
        .map(|p| {
            let mut v = json!({"author": author(&p.pubkey)});
            if let Some(role) = &p.role {
                v["role"] = json!(role);
            }
            v
        })
        .collect();
    row["participants"] = json!(people);
    let muted = crate::engine::zap_flow::muted_people(&e.store, q, &e.private_lists);
    let answers = rsvp::tally(&e.store, &c.address, &muted);
    let count = |s: rsvp::Status| answers.iter().filter(|a| a.status == s).count();
    row["rsvp"] = json!({
        "accepted": count(rsvp::Status::Accepted),
        "tentative": count(rsvp::Status::Tentative),
        "declined": count(rsvp::Status::Declined),
        "answers": answers.iter().take(ANSWERS).map(|a| json!({
            "author": author(&a.pubkey),
            "status": a.status.name(),
            "at": a.at.saturating_mul(1000),
        })).collect::<Vec<_>>(),
    });
    if let Some(account) = q.account.as_deref()
        && let Some(status) =
            rsvp::mine(&e.store, account, &c.address).and_then(|m| rsvp::status(&m))
    {
        row["myRsvp"] = json!(status.name());
    }
}
