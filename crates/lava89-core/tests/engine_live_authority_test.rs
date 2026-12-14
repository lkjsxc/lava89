#![allow(clippy::unwrap_used, clippy::expect_used)]
//! NIP-53 review regressions: who a stream's host is and what a stream row may point a media
//! element at. Only the publisher signed a 30311; a host it names is a claim until that host's
//! own proof over the coordinate verifies, and it never makes an unrelated reader the owner.
mod engine_live_support;
use engine_live_support::*;
use lava89_core::engine::Engine;
use serde_json::json;
use sha2::{Digest, Sha256};

fn proof(signer: u8, coordinate: &str) -> String {
    let digest: [u8; 32] = Sha256::digest(coordinate.as_bytes()).into();
    lava89_nips::hex(&key(signer).sign(&digest, &[5; 32]).unwrap())
}
fn hosted(proof: Option<String>) -> Engine {
    let mut e = Engine::new();
    let reader = key(2).public_key();
    let mut p = vec!["p".to_owned(), reader, String::new(), "Host".to_owned()];
    p.extend(proof);
    e.store
        .insert(activity(1, "room", "live", SEC - 30, &[p]), None);
    e
}
fn head(e: &mut Engine, reader: u8) -> serde_json::Value {
    let q = json!({"source":"live","account":key(reader).public_key()});
    rows(e, q).into_iter().next().expect("listed")
}

#[test]
fn a_forged_host_is_drawn_as_a_claim_and_owns_nothing() {
    // Publisher 1 names reader 2 as Host without 2's signature.
    let mut e = hosted(None);
    let row = head(&mut e, 2);
    assert_eq!(
        row["own"], false,
        "a stranger's claim gives the named reader nothing"
    );
    assert_eq!(row["host"]["pubkey"], key(2).public_key());
    assert_eq!(row["hostProof"], "claimed");
    assert_eq!(row["publisher"]["pubkey"], key(1).public_key());
    assert_eq!(
        head(&mut e, 1)["own"],
        true,
        "the publisher owns its activity"
    );
    // A proof by someone else, or for another stream, is no proof.
    let room = address(1, "room");
    for bad in [
        proof(3, &room),
        proof(2, &address(1, "other")),
        "00".repeat(64),
    ] {
        let mut e = hosted(Some(bad));
        let row = head(&mut e, 2);
        assert_eq!(
            (row["hostProof"].clone(), row["own"].clone()),
            (json!("claimed"), json!(false))
        );
    }
}

#[test]
fn a_host_proven_by_its_own_signature_is_shown_as_proven() {
    let mut e = hosted(Some(proof(2, &address(1, "room"))));
    let row = head(&mut e, 2);
    assert_eq!(row["hostProof"], "proven");
    assert_eq!(row["own"], true);
    assert_eq!(head(&mut e, 3)["own"], false);
    // The publisher hosting itself carries no publisher line.
    let mut e = Engine::new();
    e.store
        .insert(activity(1, "solo", "live", SEC - 30, &[]), None);
    let row = head(&mut e, 2);
    assert_eq!(row["hostProof"], "publisher");
    assert!(row.get("publisher").is_none());
}

#[test]
fn muting_the_publisher_or_the_named_host_hides_the_stream() {
    for muted in [1, 2] {
        let mut e = hosted(None);
        e.store.insert(mutes(3, &[muted]), None);
        let q = json!({"source":"live","account":key(3).public_key()});
        assert!(rows(&mut e, q).is_empty(), "muting {muted}");
        let q = json!({"source":"stream","id":address(1, "room"),"account":key(3).public_key()});
        assert!(rows(&mut e, q).is_empty(), "stream tab, muting {muted}");
    }
}

#[test]
fn playback_addresses_pass_only_on_public_https_hosts() {
    let mut e = Engine::new();
    let s = |v: &str| tag(&["streaming", v]);
    e.store.insert(
        activity(
            1,
            "room",
            "live",
            SEC - 30,
            &[
                s("https://127.0.0.1/a.m3u8"),
                s("https://user:pw@cdn.example/a.m3u8"),
                s("https://[::1]/a.m3u8"),
                s("https://cdn.example/live/a.m3u8"),
                tag(&["recording", "https://192.168.0.2/rec.mp4"]),
                tag(&["image", "https://localhost/poster.jpg"]),
            ],
        ),
        None,
    );
    let row = rows(&mut e, json!({"source":"live"})).remove(0);
    assert_eq!(row["streaming"], "https://cdn.example/live/a.m3u8");
    assert!(row.get("recording").is_none(), "{row}");
    assert!(row.get("image").is_none(), "{row}");
    for bad in [
        "https://10.1.2.3/a.m3u8",
        "https://media.local/a.m3u8",
        "https://cdn.example:8443/a.m3u8",
    ] {
        let mut e = Engine::new();
        e.store
            .insert(activity(1, "x", "live", SEC - 30, &[s(bad)]), None);
        let row = rows(&mut e, json!({"source":"live"})).remove(0);
        assert!(row.get("streaming").is_none(), "{bad}: {row}");
    }
}

#[test]
fn a_directory_window_is_not_headed_by_the_first_stream() {
    let mut e = Engine::new();
    for (n, d) in [(1u8, "a"), (2, "b"), (3, "c")] {
        e.store
            .insert(activity(n, d, "ended", SEC - u64::from(n) * 10, &[]), None);
    }
    let all = rows(&mut e, json!({"source":"live"}));
    assert_eq!(all.len(), 3);
    let mut s = lava89_core::engine::wire::Session::default();
    review::accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"w","query":{"source":"live"}}),
        NOW,
    );
    review::accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"w","anchor":{"key":all[1]["key"]},"before":0,"after":2}),
        NOW,
    );
    let mut keys = vec![];
    for step in 0..10 {
        e.tick(NOW + 1 + step);
        for out in review::output(&mut s, &mut e) {
            if out["t"] == "rows" {
                keys = out["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|r| r["key"].clone())
                    .collect();
            }
        }
    }
    assert_eq!(keys, vec![all[1]["key"].clone(), all[2]["key"].clone()]);
}
