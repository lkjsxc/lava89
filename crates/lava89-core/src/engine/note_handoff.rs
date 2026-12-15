//! Recover only the original extension response, before the first checkpoint.
//! The ordinary signature path still owns admission, staging and persistence.
use super::*;
use crate::engine::wire::actions::{Draft, Publish, SignedHandoff};

impl Engine {
    /// True when a checkpoint already owns this key. The caller follows its
    /// status, including a first write currently committing in this Worker.
    pub fn resume_signed_note(
        &mut self,
        req: String,
        account: &str,
        key: &str,
        draft: &Draft,
        body: &SignedHandoff,
        now: u64,
    ) -> Result<bool, &'static str> {
        if !self.network.note_outbox.enabled
            || !network::note_outbox::valid_key(key)
            || req.len() > 256
            || body.signed.len() > 1024 * 1024
            || body.unsigned.len() > 1024 * 1024
        {
            return Err("rejected");
        }
        let unsigned: UnsignedNostrEvent =
            serde_json::from_str(&body.unsigned).map_err(|_| "rejected")?;
        if unsigned.pubkey != account
            || unsigned.kind != 1
            || unsigned.content.len() > 65_536
            || unsigned.tags.len() > 1_000
        {
            return Err("rejected");
        }
        let signed =
            lava89_protocol::parse_nostr_event_json(&body.signed, None).map_err(|_| "rejected")?;
        // The port may request publication of this draft, not an unrelated
        // signed body. Rebuild the exact event with the original timestamp.
        let action = crate::engine::wire::publish::publish(
            Publish::Note {
                draft: Box::new(draft.clone()),
                note_key: Some(key.into()),
                handoff: None,
            },
            self,
            account,
        )?;
        let (expected, _) = self.build(account, action, unsigned.created_at)?;
        crate::actions::validate_signed_event(&expected, &signed).map_err(|_| "rejected")?;
        crate::actions::validate_signed_event(&unsigned, &signed).map_err(|_| "rejected")?;
        if self.network.note_outbox.known(account, key) {
            return Ok(true);
        }
        if self.signing.len() >= 64
            || self.signing.contains_key(&req)
            || self.note_key_in_flight(account, key)
        {
            return Err("rejected");
        }
        self.signing.insert(
            req.clone(),
            Signing {
                event: unsigned,
                deadline: now.saturating_add(60_000),
                replaceable_base_id: None,
                follow_selection: None,
                note_key: Some(key.into()),
            },
        );
        self.accept_signature(req, Some(signed), None, now, || {});
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::accounts::Accounts;

    #[test]
    fn handoff_resumes_while_another_account_signs_the_same_key()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut accounts = Accounts::default();
        let key = "12345678-1234-1234-1234-123456789abc";
        let mut engine = Engine::new();
        engine.client_tag = false;
        engine.network.note_outbox.enabled = true;
        engine
            .network
            .configure(vec!["wss://resume.test/".into()], 0);
        accounts.add("create", None)?;
        let first = accounts.active.clone().ok_or("first")?;
        let mut event = UnsignedNostrEvent {
            pubkey: first.clone(),
            kind: 1,
            created_at: 17,
            tags: vec![],
            content: "same key".into(),
        };
        engine.signing.insert(
            "first".into(),
            Signing {
                event: event.clone(),
                deadline: 200_000,
                replaceable_base_id: None,
                follow_selection: None,
                note_key: Some(key.into()),
            },
        );
        accounts.add("create", None)?;
        let second = accounts.active.clone().ok_or("second")?;
        assert_ne!(first, second);
        event.pubkey = second.clone();
        let signed = accounts.sign(&event)?.ok_or("signature")?;
        let body = SignedHandoff {
            unsigned: serde_json::to_string(&event)?,
            signed: serde_json::to_string(&signed)?,
        };
        let draft: Draft = serde_json::from_str(r#"{"text":"same key"}"#)?;
        assert!(!engine.resume_signed_note(
            "second".into(),
            &second,
            key,
            &draft,
            &body,
            90_000
        )?);
        assert!(engine.note_key_in_flight(&first, key));
        assert!(engine.note_key_in_flight(&second, key));
        engine.discard_signed_note(&first, key, 90_001);
        assert!(!engine.note_key_in_flight(&first, key));
        assert!(engine.network.note_outbox.pending(&signed.id));
        engine.discard_signed_note(&second, key, 90_002);
        assert!(!engine.network.note_outbox.pending(&signed.id));
        Ok(())
    }

    #[test]
    fn handoff_resumes_original_only_and_never_publishes_before_commit()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut accounts = Accounts::default();
        accounts.add("create", None)?;
        let account = accounts.active.clone().ok_or("account")?;
        let key = "12345678-1234-1234-1234-123456789abc";
        let event = UnsignedNostrEvent {
            pubkey: account.clone(),
            kind: 1,
            created_at: 17,
            tags: vec![],
            content: "unchanged".into(),
        };
        let signed = accounts.sign(&event)?.ok_or("signature")?;
        let mut body = SignedHandoff {
            unsigned: serde_json::to_string(&event)?,
            signed: serde_json::to_string(&signed)?,
        };
        let mut draft: Draft = serde_json::from_str(r#"{"text":"different"}"#)?;
        let mut engine = Engine::new();
        engine.client_tag = false;
        engine.network.note_outbox.enabled = true;
        engine
            .network
            .configure(vec!["wss://resume.test/".into()], 0);
        assert!(
            engine
                .resume_signed_note("wrong".into(), "other", key, &draft, &body, 90_000)
                .is_err()
        );
        assert!(
            engine
                .resume_signed_note("mismatch".into(), &account, key, &draft, &body, 90_000)
                .is_err()
        );
        assert!(!engine.note_key_known(&account, key));
        draft.text = "unchanged".into();
        let valid = body.unsigned.clone();
        body.unsigned = valid.replace("unchanged", "altered");
        let _ = engine.resume_signed_note("changed".into(), &account, key, &draft, &body, 90_001);
        assert!(!engine.note_key_known(&account, key));
        body.unsigned = valid;
        assert!(!engine.resume_signed_note("post".into(), &account, key, &draft, &body, 90_002)?);
        assert!(engine.note_key_in_flight(&account, key));
        assert!(engine.resume_signed_note("other".into(), &account, key, &draft, &body, 90_003)?);
        engine.network.connected("wss://resume.test/", 90_004);
        assert!(
            !engine
                .network
                .drain_effects()
                .iter()
                .any(|e| matches!(e,network::Effect::Send(_,s) if s.contains(&signed.id)))
        );
        let checkpoint = engine.network.note_outbox.snapshot().ok_or("checkpoint")?;
        engine
            .network
            .commit_note_checkpoint(checkpoint.revision, 90_005);
        assert!(engine.resume_signed_note("after".into(), &account, key, &draft, &body, 90_006)?);
        let statuses = engine.network.note_outbox.statuses(&[key.into()]);
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].id, signed.id);
        assert!(
            !engine
                .drain()
                .iter()
                .any(|o| matches!(o, Output::Sign { .. }))
        );
        Ok(())
    }
}
