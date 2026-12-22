use lava89_core::engine::dm::{self, Inbox, Query};
use lava89_nips::keys::SecretKey;
type Result = std::result::Result<(), Box<dyn std::error::Error>>;

#[test]
fn retained_history_depends_on_message_bytes() -> Result {
    let sender = SecretKey::from_bytes([1; 32])?;
    let reader = SecretKey::from_bytes([2; 32])?;
    let query = Query {
        account: reader.public_key(),
        unread_only: true,
        ..Default::default()
    };
    let mut counts = Vec::new();
    for text in ["private".to_owned(), "x".repeat(dm::MAX_TEXT)] {
        let mut inbox = Inbox::default();
        for at in 1..=500 {
            inbox.insert(
                &query.account,
                lava89_nips::dm::message(
                    sender.public_key(),
                    &[reader.public_key()],
                    &text,
                    at,
                    None,
                    None,
                )?,
            )?;
        }
        counts.push(
            inbox
                .snapshot(&query, "live", None, false)
                .unread
                .unwrap_or_default(),
        );
    }
    assert_eq!(counts[0], 500);
    assert!((1..counts[0]).contains(&counts[1]), "{counts:?}");
    Ok(())
}

#[test]
fn a_durable_seen_tie_can_outlive_the_device_budget() -> Result {
    let mut inbox = Inbox::default();
    let key = format!("{}:{}", "a".repeat(64), "b".repeat(64));
    inbox.marks.insert(
        key.clone(),
        dm::Mark {
            at: 1000,
            ids: (0..8001).map(|id| format!("{id:064x}")).collect(),
        },
    );
    let mut restored = Inbox::default();
    restored.observe_memory(Some(0.5));
    restored.restore_marks(&serde_json::to_string(&inbox.marks)?)?;
    assert_eq!(restored.marks[&key].ids.len(), 8001);
    Ok(())
}
