//! Publication progress reaches the caller once per relay, within the caller's deadline.
use super::*;

const SECOND: &str = "wss://second.test/";

fn network() -> LibraryNetwork {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into(), SECOND.into()], NOW)
        .expect("relays");
    lib
}

#[test]
fn publication_reports_each_answer_before_a_silent_relay_times_out() {
    let mut lib = network();
    lib.effects();
    lib.connected(RELAY, NOW + 1);
    lib.connected(SECOND, NOW + 1);
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind: 1,
            tags: vec![],
            content: "post".into(),
        },
        &generate_secret_key(),
    )
    .expect("signed");
    lib.publish("p".into(), json!(event), 2_000, NOW + 2)
        .expect("publish");
    let sent = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "EVENT")
        .expect("EVENT");
    lib.frame_sent(RELAY, &sent.to_string(), true);
    lib.frame_sent(SECOND, &sent.to_string(), true);
    let ok = json!(["OK", event.id, false, "blocked: no"]).to_string();
    lib.message(RELAY, &ok, NOW + 3);
    let answer = json!({"url":RELAY,"ok":false,"message":"blocked: no"});
    assert_eq!(
        lib.output(),
        vec![json!({"t":"publish-relay","req":"p","result":answer})]
    );
    // A repeated OK is not a second answer.
    lib.message(RELAY, &ok, NOW + 4);
    lib.timer_tick(NOW + 2_001, NOW + 1_901);
    assert!(lib.output().is_empty());
    lib.timer_tick(NOW + 2_002, NOW + 2_001);
    let output = lib.output();
    assert_eq!(output.len(), 1);
    assert_eq!(output[0]["t"], "published");
    let relays = output[0]["result"]["relays"].as_array().expect("relays");
    assert!(relays.contains(&answer));
    assert!(relays.contains(&json!({"url":SECOND,"ok":false,"message":"timeout"})));
}
