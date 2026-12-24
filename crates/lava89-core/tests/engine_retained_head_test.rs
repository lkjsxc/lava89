#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};
use serde_json::{Value, json};

fn rows(messages: &[Value]) -> Vec<String> {
    messages.iter().find(|m| m["t"] == "rows").expect("window")["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| row["key"].as_str().expect("key").to_owned())
        .collect()
}

#[test]
fn a_top_window_keeps_the_loaded_rows_and_an_arrival_replaces_the_oldest() {
    let mut engine = Engine::new();
    let mut wire = wire::Session::default();
    engine.signed_out_global_filter = false;
    let template = event(1, 1, "retained body", vec![]);
    for at in 1..=950 {
        let mut value = template.clone();
        value.created_at = at;
        value.id = format!("{at:064x}");
        engine.store.insert(value, None);
    }
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"open","sub":"feed","query":{"source":"global"}}),
        0,
    );
    output(&mut wire, &mut engine);
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"window","sub":"feed","anchor":{"key":format!("{:064x}", 80)},"before":800,"after":60,"retainAbove":true}),
        1,
    );
    let previously_loaded = rows(&output(&mut wire, &mut engine));
    assert_eq!(previously_loaded.len(), 930);
    let tail = previously_loaded.last().expect("tail");
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"window","sub":"feed","anchor":"top","headThrough":tail,"before":0,"after":60}),
        2,
    );
    assert_eq!(rows(&output(&mut wire, &mut engine)), previously_loaded);
    let arrival = event(951, 1, "new arrival", vec![]);
    let id = arrival.id.clone();
    engine.enqueue("cache".into(), arrival);
    engine.tick(100);
    let updates = output(&mut wire, &mut engine);
    assert!(updates.iter().any(|msg| msg["t"] == "patch"
        && msg["ops"].as_array().is_some_and(|ops| {
            ops.iter().any(|op| {
                op["op"] == "insert"
                    && op["before"] == previously_loaded[0]
                    && op["rows"][0]["key"] == id
            }) && ops
                .iter()
                .any(|op| op["op"] == "remove" && op["key"] == tail.as_str())
        })));
    let tail = &previously_loaded[previously_loaded.len() - 2];
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"window","sub":"feed","anchor":"top","headThrough":tail,"before":0,"after":60}),
        101,
    );
    let current = rows(&output(&mut wire, &mut engine));
    assert_eq!(current[0], id);
    assert_eq!(
        current[1..],
        previously_loaded[..previously_loaded.len() - 1]
    );
}

#[test]
fn a_head_followed_after_a_return_does_not_grow_with_arrivals() {
    for source in ["global", "notifications"] {
        let mut engine = Engine::new();
        let mut wire = wire::Session::default();
        engine.signed_out_global_filter = false;
        let owner = "a".repeat(64);
        let post = |at: u64| {
            let tags = vec![vec!["p".into(), owner.clone()]];
            event(at, 1, &format!("post {at}"), tags)
        };
        for at in 1..=100 {
            engine.store.insert(post(at), None);
        }
        accept(
            &mut wire,
            &mut engine,
            json!({"t":"open","sub":"feed","query":{"source":source,"account":owner}}),
            0,
        );
        output(&mut wire, &mut engine);
        accept(
            &mut wire,
            &mut engine,
            json!({"t":"window","sub":"feed","anchor":"top","before":0,"after":80}),
            1,
        );
        let mut shown = rows(&output(&mut wire, &mut engine));
        assert_eq!(shown.len(), 80, "{source}");
        accept(
            &mut wire,
            &mut engine,
            json!({"t":"window","sub":"feed","anchor":"top","headThrough":shown[79],"before":0,"after":60}),
            2,
        );
        assert_eq!(rows(&output(&mut wire, &mut engine)), shown, "{source}");
        for at in 101..=150 {
            engine.enqueue("cache".into(), post(at));
            engine.tick(at * 1000);
            for message in output(&mut wire, &mut engine) {
                if message["t"] == "rows" {
                    shown = rows(&[message]);
                    continue;
                }
                for op in message["ops"].as_array().into_iter().flatten() {
                    match op["op"].as_str() {
                        Some("insert") => {
                            let at = shown.iter().position(|key| op["before"] == key.as_str());
                            let at = at.unwrap_or(shown.len());
                            let keys = op["rows"].as_array().expect("rows").iter();
                            let keys: Vec<_> = keys
                                .map(|row| row["key"].as_str().expect("key").to_owned())
                                .collect();
                            shown.splice(at..at, keys);
                        }
                        Some("remove") => shown.retain(|key| op["key"] != key.as_str()),
                        _ => {}
                    }
                }
            }
        }
        assert_eq!(shown.len(), 80, "{source}: fifty arrivals, the same window");
        assert_eq!(
            shown
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            80
        );
    }
}

#[test]
fn a_paged_notification_feed_keeps_new_groups_above_its_loaded_tail() {
    let mut engine = Engine::new();
    let mut wire = wire::Session::default();
    let owner = generate_secret_key();
    let make_target = |created_at| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at,
                kind: 1,
                content: "notification target".into(),
                tags: vec![],
            },
            &owner,
        )
        .expect("signed target")
    };
    let account = make_target(1).pubkey;
    let make_group = |at| {
        let target = make_target(at - 1);
        let reaction = event(
            at,
            7,
            "+",
            vec![
                vec!["e".into(), target.id.clone()],
                vec!["p".into(), account.clone()],
            ],
        );
        (target, reaction)
    };
    for at in 10..13 {
        let (target, reaction) = make_group(at);
        engine.store.insert(target, None);
        engine.store.insert(reaction, None);
    }
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"open","sub":"feed","query":{"source":"notifications","account":account}}),
        0,
    );
    let loaded = rows(&output(&mut wire, &mut engine));
    assert_eq!(loaded.len(), 3);
    accept(
        &mut wire,
        &mut engine,
        json!({"t":"window","sub":"feed","anchor":{"key":loaded[2]},"before":3,"after":60,"retainAbove":true}),
        1,
    );
    assert_eq!(rows(&output(&mut wire, &mut engine)), loaded);
    let (target, arrival) = make_group(14);
    engine.store.insert(target, None);
    engine.enqueue("cache".into(), arrival);
    engine.tick(100);
    let updates = output(&mut wire, &mut engine);
    assert!(
        updates.iter().any(|message| message["t"] == "patch"
            && message["ops"].as_array().is_some_and(|ops| ops
                .iter()
                .any(|op| { op["op"] == "insert" && op["before"] == loaded[0] }))),
        "{updates:?}"
    );
    assert!(updates.iter().all(|m| m["t"] != "fresh" || m["count"] == 0));
}
