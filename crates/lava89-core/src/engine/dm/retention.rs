//! Eviction uses the same private page boundaries as projection.
use super::*;
use std::cmp::Reverse;

impl Inbox {
    pub(super) fn insert_message<'a>(
        &mut self,
        account: &str,
        mut message: Message,
        readers: impl IntoIterator<Item = &'a Query>,
    ) -> Result<bool, &'static str> {
        let budget = self.budget();
        let (messages, revision, used) = if message.legacy {
            (
                &mut self.archive,
                &mut self.archive_revision,
                &mut self.archive_bytes,
            )
        } else {
            (&mut self.messages, &mut self.revision, &mut self.live_bytes)
        };
        let key = (account.to_owned(), message.id.clone());
        if messages.contains_key(&key) {
            return Ok(false);
        }
        message.retained_bytes = message.charge(account);
        let free = budget
            .checked_sub(message.retained_bytes)
            .ok_or("too-large")?;
        if *used > free {
            let victims = eviction(
                messages,
                *used - free,
                readers.into_iter().filter(|q| {
                    q.archive == message.legacy && !q.unread_only && q.conversation.is_some()
                }),
            )
            .ok_or("too-large")?;
            for key in victims {
                if let Some(row) = messages.remove(&key) {
                    *used -= row.retained_bytes;
                }
            }
        }
        // Freeze the fallback on first admission so a late hint cannot shrink
        // a populated pool below the bytes it already holds.
        self.byte_budget.get_or_insert(budget);
        *used += message.retained_bytes;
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
    needed: usize,
    readers: impl Iterator<Item = &'a Query>,
) -> Option<Vec<Key>> {
    let mut readers = readers.peekable();
    let mut rows: Vec<_> = messages.iter().map(|(k, m)| (k, m, usize::MAX)).collect();
    if readers.peek().is_some() {
        rows.sort_unstable_by_key(|(k, m, _)| (&k.0, &m.conversation, Reverse((m.at, &m.id))));
    }
    for q in readers {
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
    // Plan the whole eviction before mutating. A large arrival cannot partially
    // clear history if the remaining bytes all belong to protected pages.
    rows.retain(|(_, _, d)| *d != 0);
    let rank = |&(_, m, d): &(&Key, &Message, usize)| (Reverse(d), m.at);
    let order = |a: &(&Key, &Message, usize), b: &(&Key, &Message, usize)| {
        rank(a).cmp(&rank(b)).then_with(|| a.1.id.cmp(&b.1.id))
    };
    let first = rows.iter().min_by(|a, b| order(a, b))?;
    if first.1.retained_bytes >= needed {
        return Some(vec![first.0.clone()]);
    }
    rows.sort_unstable_by(order);
    let mut victims = Vec::new();
    let mut released = 0;
    for (key, m, _) in rows {
        victims.push(key.clone());
        released += m.retained_bytes;
        if released >= needed {
            return Some(victims);
        }
    }
    None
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
#[path = "retention_tests.rs"]
mod tests;
