#![allow(clippy::unwrap_used, clippy::expect_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
use common::{event, key, tag};
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use serde_json::{Value, json};

fn details(e: &mut Engine, owner: &str, show: &str) -> Vec<Value> {
    let mut s = wire::Session::default();
    accept(
        &mut s,
        e,
        json!({"t":"open","sub":show,"query":{"source":"profile","pubkey":owner,"show":show}}),
        210_000,
    );
    output(&mut s, e)
        .into_iter()
        .filter(|v| v["t"] == "rows")
        .flat_map(|v| v["rows"].as_array().cloned().unwrap_or_default())
        .filter(|v| v["kind"] == "profile-detail")
        .collect()
}

#[test]
fn relay_list_is_latest_and_preserves_modes() {
    let mut e = Engine::new();
    let owner = key(1).public_key();
    e.store.insert(
        event(1, 10002, vec![tag(&["r", "wss://old.test"])], "", 1),
        None,
    );
    e.store.insert(
        event(
            1,
            10002,
            vec![
                tag(&["r", "wss://both.test"]),
                tag(&["r", "wss://read.test", "read"]),
                tag(&["r", "wss://write.test", "write"]),
            ],
            "",
            2,
        ),
        None,
    );
    let rows = details(&mut e, &owner, "relays");
    assert_eq!(rows.len(), 3, "{rows:?}");
    assert!(
        rows.iter()
            .any(|r| r["read"] == true && r["write"] == false)
    );
    assert!(
        rows.iter()
            .any(|r| r["read"] == false && r["write"] == true)
    );
    assert!(rows.iter().any(|r| r["read"] == true && r["write"] == true));
    assert!(
        rows.iter()
            .all(|r| !r["url"].as_str().unwrap().contains("old"))
    );
    assert!(details(&mut e, &key(3).public_key(), "relays").is_empty());
}

#[test]
fn napplets_authored_first_public_bookmarks_only() {
    let mut e = Engine::new();
    let owner = key(1).public_key();
    let make = |author, title: &str| {
        event(
            author,
            35129,
            vec![
                tag(&["d", title]),
                tag(&["x", &"a".repeat(64)]),
                tag(&["title", title]),
            ],
            title,
            1,
        )
    };
    let own = make(1, "Own");
    let saved = make(2, "Public");
    let private = make(3, "Private");
    let addressed = make(4, "Addressed");
    let a = format!("35129:{}:Addressed", addressed.pubkey);
    let book = event(
        1,
        10003,
        vec![
            tag(&["e", &saved.id]),
            tag(&["a", &a]),
            tag(&["e", &own.id]),
        ],
        &json!([["e", private.id]]).to_string(),
        2,
    );
    for v in [&own, &saved, &private, &addressed, &book] {
        e.store.insert(v.clone(), None);
    }
    let rows = details(&mut e, &owner, "napplets");
    assert_eq!(rows.len(), 3, "{rows:?}");
    assert_eq!(rows[0]["manifest"]["id"], own.id);
    assert_eq!(rows[0]["saved"], false);
    assert!(rows[1..].iter().all(|r| r["saved"] == true));
    assert!(rows.iter().all(|r| r["manifest"]["id"] != private.id));
}

#[test]
fn received_and_sent_use_trusted_receipt_not_p_tag() {
    let (store, providers, target) = common::setup();
    let mut e = Engine::new();
    e.store = store;
    e.zaps.providers = providers;
    let prepared = common::prepared(&e.store, &e.zaps.providers, &target, 100);
    let receipt = common::receipt(&prepared, 110);
    e.store.insert(receipt.clone(), None);
    e.zaps
        .receipts
        .sync(
            &e.store,
            &e.zaps.providers,
            std::slice::from_ref(&receipt.id),
            210,
        )
        .unwrap();
    e.zaps.receipts.advance(&e.store, &e.zaps.providers, 210, 4);
    let received = details(&mut e, &key(2).public_key(), "zaps");
    assert_eq!(received.len(), 1, "{received:?}");
    assert_eq!(received[0]["actor"]["pubkey"], key(1).public_key());
    assert_eq!(received[0]["amountMsat"], "21000");
    assert_eq!(received[0]["eventContext"][0]["state"], "ok");
    let sent = details(&mut e, &key(1).public_key(), "zaps-sent");
    assert_eq!(sent.len(), 1, "{sent:?}");
    assert_eq!(sent[0]["actor"]["pubkey"], key(2).public_key());
    assert!(details(&mut e, &key(4).public_key(), "zaps-sent").is_empty());
}
