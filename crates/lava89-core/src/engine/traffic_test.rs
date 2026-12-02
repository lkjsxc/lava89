use super::*;
#[test]
fn traffic_reload_reset_and_utf8_payload_counts() -> serde_json::Result<()> {
    let mut t = Traffic::new(42);
    let relay = "wss://relay.example/";
    let incoming = r#"["EVENT","sub",{"content":"日本語"}]"#;
    let outgoing = r#"["EVENT",{"content":"hi"}]"#;
    t.record(relay, incoming, false);
    t.record(relay, outgoing, true);
    t.record(relay, " [ \"EOSE\",\"sub\"]", false);
    let raw = serde_json::to_string(&t)?;
    let restored = Traffic::restore(Some(&raw), 100);
    assert_eq!(t.view(), restored.view());
    assert_eq!(
        restored.total.bytes_in,
        (incoming.len() + " [ \"EOSE\",\"sub\"]".len()) as u64
    );
    assert_eq!(restored.total.bytes_out, outgoing.len() as u64);
    assert_eq!(restored.total.events_received, 1);
    assert_eq!(restored.total.events_sent, 1);
    let reset = Traffic::new(100);
    assert_eq!(reset.total, Counts::default());
    assert_eq!(reset.started_at, 100);
    assert_eq!(reset.view()["relays"], serde_json::json!([]));
    Ok(())
}
