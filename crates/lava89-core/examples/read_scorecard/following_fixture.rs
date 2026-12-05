//! Signed asymmetric holdings shared by both scorecard arms.
use super::fixture::{AUTHORS, Failure, Fixture, RELAYS, Relay, START, signed, url};
use lava89_core::engine::protocol::{Query, Source};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

const DEPTH: usize = 2;
pub(super) const HEAD: &str = "following";

pub(super) fn fixture() -> Result<Fixture, Failure> {
    let owner = signed(AUTHORS, START / 1000 - 1000, 0, vec![], "{}".into())?;
    let mut events = Vec::new();
    let mut context = vec![owner.clone()];
    let mut people = Vec::new();
    for person in 0..AUTHORS {
        let outboxes: &[usize] = match person {
            0..100 => &[2],
            100..200 => &[3],
            200..240 => &[2, 3],
            240..270 => &[4],
            270..290 => &[5],
            _ => &[],
        };
        for layer in 0..DEPTH {
            events.push(signed(
                person,
                START / 1000 - 1 - (layer * AUTHORS + person) as u64,
                1,
                vec![],
                format!("Following witness {person} {layer}"),
            )?);
        }
        people.push(vec!["p".into(), events[person * DEPTH].pubkey.clone()]);
        if !outboxes.is_empty() {
            context.push(signed(
                person,
                START / 1000 - 1_000,
                10002,
                outboxes
                    .iter()
                    .map(|&i| vec!["r".into(), url(i), "write".into()])
                    .collect(),
                String::new(),
            )?);
        }
    }
    context.push(signed(
        AUTHORS,
        START / 1000 - 1_000,
        3,
        people,
        String::new(),
    )?);
    let relays: Vec<_> = (0..RELAYS)
        .map(|i| Relay {
            url: url(i),
            events: (0..events.len())
                .filter(|&event| {
                    let person = event / DEPTH;
                    match i {
                        0 | 1 => person >= 220,
                        2 => person < 100 || (200..220).contains(&person) || person >= 240,
                        3 => (100..200).contains(&person) || person >= 220,
                        4 => (240..270).contains(&person),
                        5 => (270..290).contains(&person),
                        _ => false,
                    }
                })
                .collect(),
            latency: match i {
                0 | 1 => 150,
                2 => 75,
                3 => 140,
                4 => 90,
                5 => 3_800,
                _ => 150,
            },
            limit: 70,
            refuses: i == 4,
        })
        .collect();
    let wanted: BTreeSet<_> = events.iter().map(|e| e.id.clone()).collect();
    let screens = BTreeMap::from([(
        HEAD.into(),
        (0..10)
            .map(|person| events[person * DEPTH].id.clone())
            .collect(),
    )]);
    let queries = vec![(
        HEAD.into(),
        Query {
            source: Source::Home,
            account: Some(owner.pubkey),
            ..Default::default()
        },
    )];
    let mut digest = Sha256::new();
    for event in context.iter().chain(&events) {
        digest.update(event.id.as_bytes());
    }
    for relay in &relays {
        digest.update(format!(
            "{}:{:?}:{}:{}:{}",
            relay.url, relay.events, relay.latency, relay.limit, relay.refuses
        ));
    }
    Ok(Fixture {
        events,
        context,
        relays,
        queries,
        eligible: BTreeMap::from([(HEAD.into(), wanted.clone())]),
        wanted,
        screens,
        fingerprint: format!("{:x}", digest.finalize()),
    })
}
