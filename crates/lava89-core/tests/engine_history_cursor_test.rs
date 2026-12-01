//! A nonadvancing inclusive page must retain live rows and allow later progress.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
#[allow(dead_code)]
mod engine_time_older_support;
use engine_time_older_support::{A, RelayFixture, sign};
use lava89_core::engine::{
    protocol::{Output, Patch},
    wire::RelayConfig,
};
use lava89_protocol::generate_secret_key;
use serde_json::{Value, json};

fn history(f: &RelayFixture, until: u64) -> Value {
    f.requests(A, 1)
        .into_iter()
        .rev()
        .find(|request| request[2]["until"] == until)
        .cloned()
        .expect("historical request at the inclusive boundary")
}

fn snapshot(f: &mut RelayFixture) -> Vec<String> {
    f.input(json!({
        "t":"window","sub":"feed","anchor":"top","before":0,"after":50
    }));
    f.rows("feed")
}

#[test]
fn stalled_inclusive_page_keeps_live_rows_and_advances_when_the_route_recovers() {
    let actor = generate_secret_key();
    let [a, b, c, newer, older, deep] = [
        (100, "tie a"),
        (100, "tie b"),
        (100, "tie c"),
        (101, "new live row"),
        (99, "recovered older row"),
        (98, "last older row"),
    ]
    .map(|(at, text)| sign(&actor, 1, at, text, vec![]));
    let mut f = RelayFixture::new(&[A]);
    f.engine.network.relays.get_mut(A).unwrap().max_reqs = 8;
    f.input(json!({
        "t":"open","sub":"feed","query":{
            "source":"profile","pubkey":a.pubkey,"since":80000
        }
    }));
    f.tick(150);
    let head = f.request(A, 1);
    f.page(A, &head[1], &[&a, &b, &c]);
    f.tick(150);
    f.tick(150);
    let stalled = history(&f, 100);
    f.page(A, &stalled[1], &[&a, &b, &c]);
    f.tick(150);
    f.tick(150);
    let requests = f.requests(A, 1).len();
    for _ in 0..4 {
        f.tick(150);
    }
    assert_eq!(
        f.requests(A, 1).len(),
        requests,
        "a full tied page must not reopen its unchanged inclusive cursor"
    );
    // Wire Profile snapshots also contain their synthetic profile header.
    let mut initial = snapshot(&mut f);
    initial.sort();
    let mut expected = vec![
        format!("profile:{}", a.pubkey),
        a.id.clone(),
        b.id.clone(),
        c.id.clone(),
    ];
    expected.sort();
    assert_eq!(
        initial, expected,
        "the profile header and exactly the three tied notes remain visible"
    );

    f.receive(A, json!(["EVENT", head[1], newer]));
    f.now += 150;
    f.engine.tick(f.now);
    assert!(
        f.engine.drain().iter().any(|output| match output {
            Output::Rows { sub, items, .. } if sub == "feed" => {
                items.iter().any(|row| row.id == newer.id)
            }
            Output::Patch { sub, ops, .. } if sub == "feed" => ops
                .iter()
                .any(|op| { matches!(op, Patch::Upsert { item, .. } if item.id == newer.id) }),
            _ => false,
        }),
        "skipping a history no-op must not suppress newly arrived rows"
    );
    f.tick(150);

    // Replacing the route releases its completed page evidence while retaining
    // the view's inclusive cursor. The recovered route can now return older data.
    let previous_requests = f.requests(A, 1).len();
    f.engine.configure_relays(vec![], f.now).unwrap();
    f.engine
        .configure_relays(
            vec![RelayConfig {
                url: A.into(),
                read: true,
                write: false,
                search: false,
            }],
            f.now + 1,
        )
        .unwrap();
    f.engine.network.relay_information(
        A,
        r#"{"supported_nips":[1],"limitation":{"max_limit":3,"max_filters":4}}"#,
    );
    f.engine.network.relays.get_mut(A).unwrap().max_reqs = 8;
    f.tick(150);
    f.tick(150);
    let resumed: Vec<_> = f
        .requests(A, 1)
        .into_iter()
        .skip(previous_requests)
        .cloned()
        .collect();
    assert!(resumed.iter().any(|request| request[2]["until"] == 100));
    for request in resumed {
        if request[2]["until"] == 100 {
            f.page(A, &request[1], &[&a, &b, &older]);
        } else if request[2]["until"].is_null() {
            f.page(A, &request[1], &[&newer, &a, &b]);
        }
    }
    f.tick(150);
    f.tick(150);
    let continued = history(&f, 99);
    f.page(A, &continued[1], &[&older, &deep]);
    f.tick(150);
    f.tick(150);
    let rows = snapshot(&mut f);
    assert!(rows.contains(&newer.id));
    assert!(rows.contains(&older.id));
    assert!(rows.contains(&deep.id));
}
