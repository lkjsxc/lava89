//! Saved private state never falls behind what the account already stored.
use lava89_core::engine::{
    Engine,
    dm::{self, Inbox, Query},
};
use lava89_nips::{event::UnsignedEvent, keys::SecretKey};
type Result = std::result::Result<(), Box<dyn std::error::Error>>;
fn key(n: u8) -> std::result::Result<SecretKey, lava89_nips::Error> {
    SecretKey::from_bytes([n; 32])
}
#[test]
fn reading_a_partly_loaded_room_keeps_the_later_read_mark() -> Result {
    let a = key(1)?;
    let b = key(2)?;
    let me = b.public_key();
    let message = |text: &str, at| {
        lava89_nips::dm::message(
            a.public_key(),
            std::slice::from_ref(&me),
            text,
            at,
            None,
            None,
        )
    };
    let one = message("one", 100)?;
    let two = message("two", 400)?;
    let query = Query {
        account: me.clone(),
        ..Default::default()
    };
    let mut inbox = Inbox::default();
    inbox.insert(&me, one.clone())?;
    inbox.insert(&me, two.clone())?;
    let room = inbox.snapshot(&query, "live", None, false).conversations[0]
        .key
        .clone();
    inbox.seen(&me, &room)?;
    let marks = serde_json::to_string(&inbox.marks)?;
    // After a restart the older message is decrypted first, while its room is open.
    let mut restarted = Inbox::default();
    restarted.restore_marks(&marks)?;
    restarted.insert(&me, one)?;
    restarted.seen(&me, &room)?;
    restarted.insert(&me, two)?;
    let unread = restarted.snapshot(&query, "live", None, false).unread;
    assert_eq!(unread, Some(0));
    Ok(())
}
#[test]
fn a_saved_inbox_list_replaces_one_with_the_same_or_a_later_time() -> Result {
    let a = key(1)?;
    let me = a.public_key();
    let mut engine = Engine::new();
    // The first list came from a device whose clock is a minute ahead.
    for (relay, now) in [
        ("wss://one.test/", 160),
        ("wss://two.test/", 100),
        ("wss://three.test/", 100),
    ] {
        let list = dm::routing::advertisement(&engine.store, &me, &[relay.into()], now)?;
        let kind = list.kind.try_into()?;
        let event = UnsignedEvent::new(list.pubkey, list.created_at, kind, list.tags, "")
            .sign(&a, &[1; 32])?;
        engine.enqueue(
            "dm-local".into(),
            lava89_protocol::parse_nostr_event_json(&event.to_json()?, None)
                .map_err(|_| "fixture invalid")?,
        );
        engine.tick(now * 1000);
        assert_eq!(dm::routing::inboxes(&engine.store, &me)?, [relay]);
    }
    Ok(())
}
