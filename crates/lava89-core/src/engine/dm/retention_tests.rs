//! Private message retention under memory pressure.
use super::*;

fn row(n: usize, legacy: bool) -> Message {
    Message {
        retained_bytes: 0,
        id: format!("{n:064x}"),
        author: "peer".into(),
        participants: vec![],
        conversation: "room".into(),
        at: 1000, // deliberately tie every timestamp
        text: "private".into(),
        legacy,
        unread: false,
        subject: None,
        reply_to: None,
        segments: None,
        reply: None,
    }
}

#[test]
fn paging_past_capacity_keeps_concurrent_heads_cursors_and_pages() -> Result<(), &'static str> {
    let mut inbox = Inbox::default();
    for archive in [false, true] {
        let capacity = inbox.budget() / row(201, archive).charge("account");
        for n in 201..=capacity + 200 {
            inbox.insert_message("account", row(n, archive), [])?;
        }
        let head = Query {
            account: "account".into(),
            conversation: Some("room".into()),
            archive,
            ..Default::default()
        };
        let mid = Query {
            before: Some(row(4000, archive).id),
            ..head.clone()
        };
        let mut page = Query {
            before: Some(row(201, archive).id),
            ..head.clone()
        };
        for base in [101, 1] {
            for n in (base..base + 100).rev() {
                inbox.insert_message("account", row(n, archive), [&head, &mid, &page])?;
            }
            inbox.insert_message(
                "account",
                row(capacity + 300 + base, archive),
                [&head, &mid, &page],
            )?;
            let snapshot = inbox.snapshot(&page, "live", None, true);
            assert_eq!(snapshot.messages.len(), 100);
            assert_eq!(snapshot.messages[0].id, row(base + 99, archive).id);
            assert_eq!(snapshot.messages[99].id, row(base, archive).id);
            assert_eq!(
                inbox.snapshot(&mid, "live", None, false).messages[99].id,
                row(3900, archive).id
            );
            let retained = inbox.messages(archive);
            assert_eq!(retained.len(), capacity);
            for n in [4000, base + 100, capacity + 200] {
                assert!(retained.contains_key(&("account".into(), row(n, archive).id)));
            }
            page.before = Some(row(base, archive).id);
        }
    }
    Ok(())
}

#[test]
fn missing_cursor_uses_its_timestamp_and_id_in_its_own_room() -> Result<(), &'static str> {
    let mut inbox = Inbox::default();
    for n in [1, 3, 4] {
        inbox.insert_message("account", row(n, false), [])?;
    }
    let q = Query {
        account: "account".into(),
        conversation: Some("room".into()),
        before: Some(row(2, false).id),
        before_at: Some(1000),
        ..Default::default()
    };
    let result = inbox.snapshot(&q, "live", None, false);
    assert_eq!(result.messages.len(), 1);
    assert_eq!(result.messages[0].id, row(1, false).id);
    Ok(())
}

#[test]
fn mixed_sizes_evict_atomically_and_release_charges_with_each_account() -> Result<(), &'static str>
{
    let cost = row(1, false).charge("a");
    let mut inbox = Inbox {
        byte_budget: Some(4 * cost),
        ..Default::default()
    };
    for archive in [false, true] {
        for n in 1..=4 {
            assert!(inbox.insert_message("a", row(n, archive), [])?);
            assert!(!inbox.insert_message("a", row(n, archive), [])?);
        }
        let head = Query {
            account: "a".into(),
            conversation: Some("room".into()),
            limit: Some(3),
            archive,
            ..Default::default()
        };
        let mut large = row(5, archive);
        large.subject = Some("s".repeat(cost));
        let revision = inbox.revision(&head);
        assert_eq!(
            inbox.insert_message("b", large.clone(), [&head]),
            Err("too-large")
        );
        assert_eq!(inbox.revision(&head), revision);
        assert_eq!(inbox.messages(archive).len(), 4);
        let page = Query {
            limit: Some(2),
            ..head
        };
        assert!(inbox.insert_message("b", large, [&page])?);
        assert_eq!(inbox.messages(archive).len(), 3);
        assert_eq!(
            inbox.snapshot(&page, "live", None, false).messages[1].id,
            row(3, archive).id
        );
    }
    assert_eq!(
        (inbox.live_bytes, inbox.archive_bytes),
        (4 * cost, 4 * cost)
    );
    inbox.retain_archive(&BTreeSet::new());
    assert_eq!((inbox.live_bytes, inbox.archive_bytes), (4 * cost, 0));
    inbox.retain_messages(&BTreeSet::from(["a".into()]));
    assert_eq!(inbox.live_bytes, 2 * cost);
    inbox.retain_accounts(&BTreeSet::new());
    assert_eq!(inbox.live_bytes, 0);
    Ok(())
}

#[test]
fn repeated_segment_payloads_count_each_owned_copy() {
    let mut rich = row(1, false);
    let plain = rich.charge("a");
    let url = "x".repeat(2048);
    rich.segments = Some(vec![serde_json::json!({"k":"emoji","url":url}); 10]);
    assert!(rich.charge("a") >= plain + 10 * url.len());
}
