//! Eviction uses the same private page boundaries as projection.
use super::*;
use std::cmp::Reverse;

impl Inbox {
    pub(super) fn insert_message<'a>(
        &mut self,
        account: &str,
        message: Message,
        readers: impl IntoIterator<Item = &'a Query>,
    ) -> Result<bool, &'static str> {
        let (messages, revision) = if message.legacy {
            (&mut self.archive, &mut self.archive_revision)
        } else {
            (&mut self.messages, &mut self.revision)
        };
        let key = (account.to_owned(), message.id.clone());
        if messages.contains_key(&key) {
            return Ok(false);
        }
        if messages.len() >= MAX_MESSAGES {
            let victim = eviction(
                messages,
                readers.into_iter().filter(|q| {
                    q.archive == message.legacy && !q.unread_only && q.conversation.is_some()
                }),
            )
            .ok_or("too-large")?;
            messages.remove(&victim);
        }
        messages.insert(key, message);
        *revision = revision.wrapping_add(1);
        Ok(true)
    }
}

type Key = (String, String);

/// Rank by distance in messages, so timestamp ties and long quiet gaps cost no extra space.
/// Scratch holds references and distances only. No page pins outlive the current insertion.
fn eviction<'a>(
    messages: &BTreeMap<Key, Message>,
    mut readers: impl Iterator<Item = &'a Query>,
) -> Option<Key> {
    let Some(first) = readers.next() else {
        return messages
            .iter()
            .min_by_key(|(_, m)| (m.at, &m.id))
            .map(|(k, _)| k.clone());
    };
    let mut rows: Vec<_> = messages.iter().map(|(k, m)| (k, m, usize::MAX)).collect();
    rows.sort_unstable_by_key(|(k, m, _)| (&k.0, &m.conversation, Reverse((m.at, &m.id))));
    for q in std::iter::once(first).chain(readers) {
        let room = (&q.account, q.conversation.as_ref()?);
        let start = rows.partition_point(|(k, m, _)| (&k.0, &m.conversation) < room);
        let end = rows.partition_point(|(k, m, _)| (&k.0, &m.conversation) <= room);
        let page = &mut rows[start..end];
        let (cursor, offset) = q.page_start(page.iter().map(|(_, m, _)| *m));
        let last = offset + q.page_size() - 1;
        for (index, (_, _, distance)) in page.iter_mut().enumerate() {
            *distance = (*distance).min(index.abs_diff(index.clamp(cursor, last)));
        }
    }
    // At most 32 visible views each protect a cursor and up to 200 messages.
    rows.into_iter()
        .filter(|(_, _, distance)| *distance != 0)
        .min_by_key(|(_, m, distance)| (Reverse(*distance), m.at, &m.id))
        .map(|(key, _, _)| key.clone())
}

impl Query {
    pub(super) fn page_size(&self) -> usize {
        self.limit.unwrap_or(100).clamp(1, 200)
    }

    /// First protected position (including a retained cursor) and first returned row.
    pub(super) fn page_start<'a>(
        &self,
        mut rows: impl Iterator<Item = &'a Message> + Clone,
    ) -> (usize, usize) {
        let Some(before) = &self.before else {
            return (0, 0);
        };
        if let Some(i) = rows.clone().position(|m| &m.id == before) {
            return (i, i + 1);
        }
        // A different reader can have displaced this cursor before the next page opens.
        let i = self.before_at.map_or(0, |at| {
            rows.by_ref()
                .take_while(|m| (m.at, &m.id) >= (at, before))
                .count()
        });
        (i, i)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(n: usize, legacy: bool) -> Message {
        Message {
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
            for n in 201..=MAX_MESSAGES + 200 {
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
                inbox.insert_message("account", row(8300 + base, archive), [&head, &mid, &page])?;
                let snapshot = inbox.snapshot(&page, "live", None, true);
                assert_eq!(snapshot.messages.len(), 100);
                assert_eq!(snapshot.messages[0].id, row(base + 99, archive).id);
                assert_eq!(snapshot.messages[99].id, row(base, archive).id);
                assert_eq!(
                    inbox.snapshot(&mid, "live", None, false).messages[99].id,
                    row(3900, archive).id
                );
                let retained = inbox.messages(archive);
                assert_eq!(retained.len(), MAX_MESSAGES);
                for n in [4000, base + 100, 8200] {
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
}
