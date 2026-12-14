//! Re-read the canonical identity under the cross-Worker draft lock.
use super::*;

impl NoteOutbox {
    pub(crate) fn status_owner(&self, id: &str) -> Option<&str> {
        self.entries.get(id).map(|e| e.account.as_str())
    }

    pub(crate) fn status_committed(&self, id: &str) -> bool {
        self.entries
            .get(id)
            .is_some_and(|e| e.dirty <= self.committed)
    }

    pub fn admission(
        &mut self,
        account: &str,
        key: &str,
        raw: Option<&str>,
    ) -> Result<Option<String>, &'static str> {
        if !self.enabled || !valid_key(key) {
            return Err("rejected");
        }
        let bad = "storage-write-failed";
        let rows = checkpoint::decode(raw.unwrap_or("[]")).ok_or(bad)?;
        if rows.iter().any(|row| row.account != account) {
            return Err(bad);
        }
        let Some(row) = rows.into_iter().find(|e| e.status.key == key) else {
            // A missing durable row cannot authorize a second local signature.
            if self.known(account, key) {
                return Err(bad);
            }
            return Ok(None);
        };
        let id = row.status.id.clone();
        if let Some(local) = self.entries.get(&id) {
            if local.account != account || local.status.key != key {
                return Err(bad);
            }
        } else {
            let snapshot = serde_json::to_string(&[row]).map_err(|_| bad)?;
            if self.known(account, key)
                || !self.restore(account, &snapshot)
                || !self.known(account, key)
            {
                return Err(bad);
            }
        }
        Ok(Some(id))
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{KEY, RELAY, note, route};
    use super::*;

    #[test]
    fn admission_observes_a_checkpoint_committed_after_boot() -> Result<(), &'static str> {
        let mut old = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let mut successor = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let event = note()?;
        let owner = &event.pubkey;
        assert_eq!(successor.admission(owner, KEY, None)?, None);
        old.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let checkpoint = old.snapshot().ok_or("snapshot")?;
        let raw = &checkpoint.rows[0].1;
        assert!(successor.admission(owner, KEY, Some("bad")).is_err());
        assert!(successor.admission("other", KEY, Some(raw)).is_err());
        assert_eq!(
            successor.admission(owner, KEY, Some(raw))?,
            Some(event.id.clone())
        );
        assert!(successor.pending(&event.id));
        assert!(successor.admission(owner, KEY, None).is_err());
        assert_eq!(successor.admission(owner, KEY, Some(raw))?, Some(event.id));
        Ok(())
    }
}
