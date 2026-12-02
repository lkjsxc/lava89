mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, protocol::Input, wire::Session};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

fn answer(
    seed: u64,
    at: u64,
    parent: &NostrEvent,
    account: &str,
    root: Option<&NostrEvent>,
) -> Test<NostrEvent> {
    let mut tags = vec![
        vec!["e".into(), parent.id.clone(), "".into(), "reply".into()],
        vec!["p".into(), account.into()],
    ];
    if let Some(root) = root {
        tags.push(vec!["e".into(), root.id.clone(), "".into(), "root".into()]);
    }
    event(seed, at, 1, &format!("visible reply {seed}"), tags)
}
fn project(e: &mut Engine, query: Value, id: &str, now: u64) -> Test<Value> {
    let mut s = Session::default();
    let _ = e.drain();
    open(&mut s, e, "projection", query, now)?;
    let result = row(&output(&mut s, e)?, id);
    e.input(
        Input::Close {
            sub: "projection".into(),
        },
        now,
    );
    result
}
fn assert_state(note: &Value, id: &str, state: &str) {
    assert_eq!(
        note["replyTo"],
        json!({"id":id,"state":state}),
        "row: {note}"
    );
}
#[test]
fn actual_direct_parent_has_full_card_but_only_one_level() -> Test {
    let mut e = Engine::new();
    let root = event(1, 1, 1, "root, not direct parent", vec![])?;
    let parent = event(
        2,
        2,
        1,
        "direct parent https://media.test/p.jpg",
        vec![
            vec!["e".into(), root.id.clone(), "".into(), "reply".into()],
            vec!["content-warning".into(), "spoiler".into()],
        ],
    )?;
    let child = answer(3, 3, &parent, &parent.pubkey, Some(&root))?;
    put(&mut e, &[&root, &parent, &child]);
    let row = project(
        &mut e,
        json!({"source":"global","account":parent.pubkey}),
        &child.id,
        10_000,
    )?;
    let reply = &row["replyTo"];
    assert_eq!(reply["state"], "ok");
    assert_eq!(reply["id"], parent.id);
    assert_eq!(reply["author"]["pubkey"], parent.pubkey);
    assert_eq!(reply["excerpt"], "");
    let card = &reply["note"];
    assert_eq!(card["id"], parent.id);
    assert_eq!(card["cw"], "spoiler");
    assert_eq!(card["media"][0]["url"], "https://media.test/p.jpg");
    assert_eq!(card["counts"]["replies"], 1);
    assert_eq!(card["replyTo"]["id"], root.id);
    assert_eq!(card["replyTo"]["state"], "ok");
    assert!(card["replyTo"].get("note").is_none());
    let n = project(&mut e, news(&parent.pubkey), &child.id, 10_000)?;
    assert_eq!(n["type"], "reply");
    assert_eq!(n["source"], n["note"]);
    assert_eq!(n["reference"]["kind"], "reply");
    assert_eq!(n["reference"]["state"], "ok");
    assert_eq!(n["reference"]["note"], n["note"]["replyTo"]["note"]);
    Ok(())
}
#[test]
fn finite_lookup_shared_and_settles_then_late_event_wins() -> Test {
    for mode in ["missing", "error"] {
        let mut e = Engine::new();
        let parent = event(1, 1, 1, "late verified parent", vec![])?;
        let child = answer(2, 2, &parent, &parent.pubkey, None)?;
        let other = answer(3, 3, &parent, &parent.pubkey, None)?;
        put(&mut e, &[&child, &other]);
        e.input(
            Input::Configure {
                relays: vec![RELAY.into()],
            },
            0,
        );
        let mut s = Session::default();
        open(&mut s, &mut e, "news", news(&parent.pubkey), 1)?;
        let initial = row(&output(&mut s, &mut e)?, &child.id)?;
        assert_state(&initial["note"], &parent.id, "loading");
        assert_eq!(
            initial["reference"],
            json!({"id":parent.id,"state":"loading","kind":"reply"})
        );
        e.network.connected(RELAY, 2);
        let has_parent = |f: &Value| {
            f["ids"]
                .as_array()
                .is_some_and(|ids| ids.iter().any(|id| id == &parent.id))
        };
        let wire = request(&mut e, has_parent)?;
        let message = if mode == "missing" {
            json!(["EOSE", wire])
        } else {
            json!(["CLOSED", wire, "error: fixture"])
        };
        e.network.message(RELAY, &message.to_string(), 11_001);
        let settled = row(&status(&mut s, &e)?, &child.id)?;
        assert_state(&settled["note"], &parent.id, mode);
        assert_eq!(
            settled["reference"],
            json!({"id":parent.id,"state":mode,"kind":"reply"})
        );
        // A batch replacement must not discard terminal evidence or re-request an absent ID.
        e.network.plan(vec![], &e.store, 11_002);
        let after = project(&mut e, json!({"source":"global"}), &child.id, 11_003)?;
        assert_state(&after, &parent.id, mode);
        for at in [11_250, 12_000, 13_000] {
            e.tick(at);
            for frame in frame_requests(&mut e)? {
                assert!(
                    !frame
                        .as_array()
                        .ok_or("REQ")?
                        .iter()
                        .skip(2)
                        .any(has_parent),
                    "duplicate parent lookup: {frame}"
                );
                e.network
                    .message(RELAY, &json!(["EOSE", frame[1]]).to_string(), at + 1);
            }
        }
        e.enqueue("cache".into(), parent.clone());
        e.tick(14_000);
        let after = project(&mut e, news(&parent.pubkey), &child.id, 14_001)?;
        assert_eq!(after["note"]["replyTo"]["state"], "ok");
        assert_eq!(after["reference"]["note"]["id"], parent.id);
    }
    Ok(())
}
#[test]
fn unavailable_parent_never_exposes_body_author_or_media() -> Test {
    for state in ["muted", "deleted", "expired"] {
        let mut e = Engine::new();
        let viewer = event(1, 1, 1, "viewer", vec![])?;
        let tags = if state == "expired" {
            vec![vec!["expiration".into(), "20".into()]]
        } else {
            vec![]
        };
        let parent = event(
            2,
            2,
            1,
            "secret-parent-body https://media.test/secret.jpg",
            tags,
        )?;
        let child = answer(3, 3, &parent, &viewer.pubkey, None)?;
        put(&mut e, &[&viewer, &parent, &child]);
        if state == "muted" {
            let mute = event(
                1,
                4,
                10000,
                "",
                vec![vec!["p".into(), parent.pubkey.clone()]],
            )?;
            put(&mut e, &[&mute]);
        } else if state == "deleted" {
            let delete = event(2, 4, 5, "", vec![vec!["e".into(), parent.id.clone()]])?;
            e.enqueue("cache".into(), delete);
            e.tick(10_000);
        } else {
            e.advance_visibility_clock(20_000);
        }
        let timeline = project(
            &mut e,
            json!({"source":"global","account":viewer.pubkey}),
            &child.id,
            25_000,
        )?;
        assert_state(&timeline, &parent.id, state);
        let n = project(&mut e, news(&viewer.pubkey), &child.id, 25_000)?;
        assert_state(&n["note"], &parent.id, state);
        assert_eq!(
            n["reference"],
            json!({"id":parent.id,"kind":"reply","state":state})
        );
        assert_eq!(n["source"], n["note"]);
        assert!(!n.to_string().contains("secret-parent-body"));
        assert!(!n.to_string().contains(&parent.pubkey));
    }
    Ok(())
}
