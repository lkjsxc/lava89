//! One explicit caller identity. The shared policy owns each socket's challenge,
//! blocked requests, signing generation, verification and ACK-gated retries.
use super::*;
use lava89_protocol::{is_pubkey, parse_nostr_event_value};

impl LibraryNetwork {
    pub fn enable_auth(&mut self, key: &str, now: u64) -> Result<(), &'static str> {
        if self.auth_key.is_some() || !is_pubkey(key) {
            return Err("invalid-auth-pubkey");
        }
        self.auth_key = Some(key.to_owned());
        self.net
            .set_auth_accounts(self.auth_key.as_slice(), Some(key), now);
        Ok(())
    }

    pub(super) fn can_auth_read(&self, relay: &str, wire: &str) -> bool {
        self.auth_key.as_ref().is_some_and(|key| {
            self.net.requests.values().any(|r| {
                r.relay == relay
                    && r.sent
                    && r.wire_id == wire
                    && auth::request_needs(&r.filter, key, Some(key))
            })
        })
    }

    pub(super) fn can_auth_write(&self, relay: &str, id: &str) -> bool {
        self.net.publications.get(id).is_some_and(|p| {
            self.auth_key.as_ref() == Some(&p.auth_account)
                && p.deliveries.get(relay).is_some_and(|d| d == "pending")
        })
    }

    pub(super) fn drive_auth(&mut self, now: u64) {
        let Some(key) = self.auth_key.as_deref() else {
            return;
        };
        let job = if self.signing.is_none() {
            self.net.next_auth(self.auth_key.as_slice(), Some(key), now)
        } else {
            None
        };
        self.update_waits();
        if let Some(job) = job {
            self.signing = Some((job.relay.clone(), job.token()));
            self.output.push(json!({"t":"auth","relay":job.relay,
                "token":job.token().to_string(),"event":job.event}));
        }
        // Authentication failure can finish a publication without a second OK.
        for (id, post) in &mut self.posts {
            let Some(p) = self.net.publications.get(id) else {
                continue;
            };
            for (url, answer) in &mut post.answers {
                if answer.is_none() && p.deliveries.get(url).is_some_and(|v| v == "rejected") {
                    *answer = Some((false, p.messages.get(url).cloned().unwrap_or_default()));
                }
            }
        }
    }

    // Report both the active call and reads queued behind it. Once signed,
    // an unanswered AUTH or retried REQ is waiting on the relay again.
    fn update_waits(&mut self) {
        let Some(key) = self.auth_key.as_deref() else {
            return;
        };
        let mut waiting = BTreeSet::new();
        for (url, r) in &self.net.relays {
            for id in r.auth.signing_reads(key) {
                let Some(q) = self.net.requests.get(id) else {
                    continue;
                };
                if q.complete || !auth::request_needs(&q.filter, key, Some(key)) {
                    continue;
                }
                for sub in &q.members {
                    if self.subs.get(sub).is_some_and(|s| s.detailed) {
                        waiting.insert((sub.clone(), url.clone()));
                    }
                }
            }
        }
        for (sub, relay) in waiting.difference(&self.waiting) {
            self.output
                .push(json!({"t":"relay-wait","sub":sub,"relay":relay}));
        }
        for (sub, relay) in self.waiting.difference(&waiting) {
            if self.subs.contains_key(sub) {
                self.output
                    .push(json!({"t":"relay-resume","sub":sub,"relay":relay}));
            }
        }
        self.waiting = waiting;
    }

    pub fn auth_reply(&mut self, relay: &str, token: u64, value: &Value, now: u64) {
        if !self
            .signing
            .as_ref()
            .is_some_and(|(url, id)| url == relay && *id == token)
        {
            return;
        }
        // A stale reply releases only its own physical slot. The socket's
        // generation still controls whether the signature can be used.
        self.signing = None;
        if let Some(job) = self
            .net
            .relays
            .get(relay)
            .and_then(|r| r.auth.unsigned_job(token))
        {
            let event = parse_nostr_event_value(value, None).map_err(|_| "authentication-failed");
            self.net.auth_signed(&job, event, now);
        }
        self.tick(now);
    }
}
