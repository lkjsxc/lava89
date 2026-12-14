#![allow(clippy::expect_used)]
use super::*;
#[path = "network_resume_fixture_test.rs"]
mod fixture;
use fixture::*;

#[test]
fn partial_replay_matches_uninterrupted_controls() {
    let notes = events();
    for family in [
        Family::Exact,
        Family::ExactFull,
        Family::Timeline,
        Family::Tag,
        Family::Time,
        Family::Truncated,
    ] {
        for backlog in [false, true] {
            let (control, _, _, _) = run(family, &notes, false, false, backlog);
            let (before, partial, bytes_before, time_before) =
                run(family, &notes, true, false, backlog);
            let (after, _, bytes_after, time_after) = run(family, &notes, true, true, backlog);
            assert_eq!(before, control, "{family:?} baseline");
            assert_eq!(after, control, "{family:?} candidate");
            let should_resume = matches!(family, Family::Exact | Family::ExactFull) && !backlog;
            assert_eq!(bytes_after < bytes_before, should_resume);
            assert_eq!(time_after < time_before, should_resume);
            eprintln!(
                "{family:?} backlog={backlog} partial_bytes={partial} replay={bytes_before}/{bytes_after} model_completion_ms={time_before}/{time_after}"
            );
        }
    }
}

#[test]
fn evicted_or_unverified_ids_and_changed_quota_force_full_replay() {
    let notes = events();
    let (mut n, mut store, _, first) = setup(Family::ExactFull, &notes);
    deliver(&mut n, &mut store, &first[1], &notes[0], true, NOW + 220);
    let r = n.requests.values().next().expect("request");
    let mut filter = r.filter.clone();
    let empty = Store::new(100);
    assert!(!r.resume_ids(&mut filter, 3, Some(&empty)));
    assert!(!r.resume_ids(&mut filter, 2, Some(&store)));
    assert_eq!(filter, r.filter);
    let mut prefix = filter.clone();
    prefix.ids.as_mut().expect("ids")[0] = "abc".into();
    assert!(!r.resume_ids(&mut prefix, 3, Some(&store)));
}

#[test]
fn rounds_transient_closed_keeps_the_live_cursor() {
    for reason in ["error: temporary", "blocked: policy", "rate-limited: rest"] {
        let mut net = Network::default();
        net.configure(vec![RELAY.into()], 0);
        let filter = NostrFilter {
            kinds: Some(vec![1]),
            ..Default::default()
        };
        net.plan(
            vec![(
                "feed".into(),
                filter,
                Query {
                    source: Source::Relay,
                    target: Some(RELAY.into()),
                    ..Default::default()
                },
            )],
            &Store::new(100),
            NOW,
        );
        net.connected(RELAY, NOW + 100);
        let req = net.requests.values().next().expect("live request");
        assert!(req.live && req.sent);
        let wire = req.wire_id.clone();
        let notes = events();
        net.message(
            RELAY,
            &json!(["EVENT", wire, notes[0]]).to_string(),
            NOW + 120,
        );
        net.observe_verified(RELAY, &notes[0], NOW + 121);
        net.message(RELAY, &json!(["EOSE", wire]).to_string(), NOW + 130);
        net.message(
            RELAY,
            &json!(["CLOSED", wire, reason]).to_string(),
            NOW + 140,
        );
        net.disconnected(RELAY, NOW + 150);
        net.wake_relays(NOW + 250);
        net.tick(NOW + 260);
        net.drain_effects();
        net.connected(RELAY, NOW + 300);
        net.tick(NOW + 3_500);
        let effects = net.drain_effects();
        let next = effects.into_iter().find_map(|e| match e {
            Effect::Send(_, s) if s.starts_with("[\"REQ\",\"w") => {
                serde_json::from_str::<Value>(&s).ok()
            }
            _ => None,
        });
        if reason.starts_with("error:") {
            let next = next.expect("live read resumed");
            assert_ne!(next[1], wire);
            assert_eq!(next[2]["since"], notes[0].created_at - 2);
            assert!(
                net.message(
                    RELAY,
                    &json!(["EVENT", next[1], notes[1]]).to_string(),
                    NOW + 3_501
                )
                .is_some()
            );
        } else {
            assert!(next.is_none());
        }
    }
}
