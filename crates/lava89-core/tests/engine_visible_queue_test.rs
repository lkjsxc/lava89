#![allow(clippy::expect_used)]
mod engine_read_union_support;
mod engine_review_support;
use engine_read_union_support::{NOW, R, event, frames};
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire::Session};
use serde_json::{Value, json};

/// A cold start queues a large bulk backlog for verification. An answer to the
/// visible Channels view must not wait behind it until the view gives up.
#[test]
fn visible_read_answer_verifies_before_bulk_backlog() {
    let owner = event(1, 1, 1, vec![]).pubkey;
    let mut e = Engine::new();
    let mut session = Session::default();
    e.input(
        lava89_core::engine::protocol::Input::Configure {
            relays: vec![R.into()],
        },
        NOW,
    );
    accept(
        &mut session,
        &mut e,
        json!({"t":"open","sub":"channels","query":{"source":"channels","account":owner}}),
        NOW + 2,
    );
    accept(
        &mut session,
        &mut e,
        json!({"t":"hint","hint":{"visibleSubs":["channels"],"focusedSub":"channels","pageHidden":false}}),
        NOW + 3,
    );
    e.network.connected(R, NOW + 4);
    let mut sent = vec![];
    let mut wire = None;
    for step in 0..40u64 {
        e.tick(NOW + 5 + step * 25);
        output(&mut session, &mut e);
        sent.extend(frames(&mut e.network));
        wire = sent
            .iter()
            .find(|f: &&Value| {
                f[0] == "REQ"
                    && f.as_array().expect("frame")[2..]
                        .iter()
                        .any(|filter| filter["kinds"] == json!([40]))
            })
            .and_then(|f| f[1].as_str())
            .map(str::to_owned);
        if wire.is_some() {
            break;
        }
    }
    let wire = wire.expect("channels read was sent");
    for i in 0..1024 {
        e.enqueue("cache".into(), event(2, NOW / 1000 - i - 1, 1, vec![]));
    }
    let channel = event(3, NOW / 1000 - 5, 40, vec![]);
    let text = json!(["EVENT", wire, channel]).to_string();
    let delivered = e
        .network
        .message(R, &text, NOW + 1_005)
        .expect("channel answer accepted");
    e.enqueue(R.into(), delivered);
    let mut verified = None;
    for turn in 1..=40u64 {
        e.tick(NOW + 1_025 + turn * 4);
        if e.store.get(&channel.id).is_some() {
            verified = Some(turn);
            break;
        }
    }
    eprintln!("1024 bulk events: visible channel answer verified in slice {verified:?}");
    assert_eq!(verified, Some(1));
    assert_eq!(
        e.store.len(),
        32,
        "the visible lane takes one event here; FIFO keeps the other 31 places of the slice"
    );
}
