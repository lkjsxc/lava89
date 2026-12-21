//! One explicit caller identity. The shared policy owns each socket's challenge,
//! blocked requests, signing generation, verification and ACK-gated retries.
use super::*;
use lava89_protocol::{is_pubkey, parse_nostr_event_value};
use sha2::{Digest, Sha256};

pub(super) const MAX_DECLINES: usize = 256;
pub(super) struct Flight {
    job: auth::AuthRequest,
    canceled: bool,
}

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

    // Never evict a refusal on setRelays. At capacity, leave new routes
    // unauthenticated instead of prompting without room for their decision.
    pub(super) fn apply_declines(&mut self, now: u64) {
        let Some(key) = self
            .auth_key
            .as_deref()
            .filter(|_| !self.declined.is_empty())
        else {
            return;
        };
        let mut denied = Vec::new();
        for (url, relay) in &self.net.relays {
            if relay.auth.pending() || !self.net.auth_needed(url, key, now) {
                continue;
            }
            let digest: [u8; 32] = Sha256::digest(url).into();
            if self.declined.contains(&digest) {
                denied.push((url.clone(), auth::Failure::Declined));
            } else if self.declined.len() >= MAX_DECLINES {
                denied.push((url.clone(), auth::Failure::Unavailable));
            }
        }
        for (url, cause) in denied {
            self.net.settle_auth(&url, key, Err(cause), now);
        }
    }

    pub(super) fn cancel_stale_signing(&mut self, now: u64) {
        if let Some(flight) = &mut self.signing
            && !flight.canceled
            && !self.net.auth_current(&flight.job, now)
        {
            flight.canceled = true;
            self.net.auth_cancel(&flight.job);
            self.output
                .push(json!({"t":"auth-cancel","relay":flight.job.relay,
                "token":flight.job.token().to_string()}));
        }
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
            self.output.push(json!({"t":"auth","relay":job.relay,
                "token":job.token().to_string(),"event":job.event}));
            self.signing = Some(Flight {
                job,
                canceled: false,
            });
        }
    }

    // AUTH can reject the last route without a second OK. Capture its answer
    // before Network::settle removes the completed publication on this tick.
    pub(super) fn capture_auth_rejections(&mut self) {
        if self.auth_key.is_none() {
            return;
        }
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

    // Only the distinct auth-declined command supplies None. An absent or
    // invalid event in an ordinary reply is a signer failure.
    pub fn auth_reply(&mut self, relay: &str, token: u64, value: Option<&Value>, now: u64) {
        let Some(flight) = self
            .signing
            .take_if(|f| f.job.relay == relay && f.job.token() == token)
        else {
            return;
        };
        if !flight.canceled && self.net.auth_current(&flight.job, now) {
            if let Some(value) = value {
                let event =
                    parse_nostr_event_value(value, None).map_err(|_| "authentication-failed");
                self.net.auth_signed(&flight.job, event, now);
            } else {
                self.declined.insert(Sha256::digest(relay).into());
                self.net
                    .auth_finished(relay, Err(auth::Failure::Declined), now);
            }
        }
        self.tick(now);
    }
}
