#![allow(clippy::expect_used)]
use super::*;
const A: &str = "wss://a.test/";
const B: &str = "wss://b.test/";

fn reader() -> LibraryReader {
    let mut c = LibraryReader::with_storage(LibraryBudgets::default(), false).expect("reader");
    c.configure(vec![A.into(), B.into(), A.into()], 0)
        .expect("relays");
    assert!(c.effects().is_empty());
    c.subscribe("s".into(), vec![json!({"kinds":[1]})], 0)
        .expect("subscribe");
    assert_eq!(c.effects().len(), 2);
    c.connected(A, 1);
    c.connected(B, 1);
    for effect in c.effects() {
        let Effect::Send(_, text) = effect else {
            unreachable!()
        };
        assert_eq!(
            serde_json::from_str::<Value>(&text).expect("REQ"),
            json!(["REQ","s",{"kinds":[1],"limit":200}])
        );
    }
    c
}

#[test]
fn eose_requires_active_wires_on_all_relays_and_fires_once() {
    let mut c = reader();
    c.message(A, r#"["EOSE","s"]"#, 1);
    c.message(B, r#"["EOSE","wrong"]"#, 2);
    c.message(B, r#"["AUTH","challenge"]"#, 2);
    assert!(c.output().is_empty() && c.effects().is_empty());
    c.message(B, r#"["EOSE","s"]"#, 3);
    assert_eq!(c.output(), [json!({"t":"eose","sub":"s"})]);
    c.message(B, r#"["EOSE","s"]"#, 4);
    assert!(c.output().is_empty());
    c.unsubscribe("s", 5);
    let effects = c.effects();
    assert_eq!(
        effects
            .iter()
            .filter(|e| matches!(e, Effect::Disconnect(_)))
            .count(),
        2
    );
    assert_eq!(
        effects
            .iter()
            .filter(|e| matches!(e, Effect::Send(_,s) if s == r#"["CLOSE","s"]"#))
            .count(),
        2
    );
    c.subscribe("again".into(), vec![json!({})], 6)
        .expect("reopen immediately");
    assert_eq!(c.effects().len(), 2);
}

#[test]
fn refusal_cannot_finish_a_read_or_disconnect_its_siblings() {
    let mut c = reader();
    c.subscribe("second".into(), vec![json!({})], 1)
        .expect("second");
    c.effects();
    c.message(A, r#"["CLOSED","s","auth-required: test"]"#, 2);
    for url in [A, B] {
        c.message(url, r#"["EOSE","s"]"#, 3);
        c.message(url, r#"["EOSE","second"]"#, 4);
    }
    assert_eq!(c.output(), [json!({"t":"eose","sub":"second"})]);
    assert!(c.effects().is_empty());
}

#[test]
fn retry_is_bounded_and_stops_without_demand() {
    let mut c = reader();
    c.disconnected(A, 10);
    c.effects();
    c.timer_tick(1009, 10);
    assert!(c.effects().is_empty());
    c.timer_tick(1010, 1009);
    assert!(matches!(&c.effects()[..], [Effect::Connect(url)] if url == A));
    c.timer_tick(16_010, 1010);
    assert!(matches!(&c.effects()[..], [Effect::Disconnect(url)] if url == A));
    c.unsubscribe("s", 16_011);
    c.effects();
    c.timer_tick(1_000_000, 16_011);
    assert!(c.effects().is_empty());
}

#[test]
fn uncached_is_only_available_to_the_memory_reader() {
    let budgets = LibraryBudgets {
        cache_bytes: 0,
        ..LibraryBudgets::default()
    };
    assert!(LibraryNetwork::with_budgets(budgets).is_err());
    assert!(LibraryReader::with_storage(budgets, true).is_err());
    let mut c = LibraryReader::with_storage(budgets, false).expect("uncached");
    c.subscribe("local".into(), vec![json!({})], 0)
        .expect("offline");
    c.timer_tick(100, 0);
    assert_eq!(c.output(), [json!({"t":"eose","sub":"local"})]);
}
