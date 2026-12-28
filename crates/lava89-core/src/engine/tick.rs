//! Bounded verification, replanning and view updates away from socket callbacks.
use super::*;
pub(super) const VERIFY_SLICE_LIMIT: usize = 32;
#[path = "tick_steps.rs"]
mod steps;
#[derive(Clone, Copy)]
pub enum TickPhase {
    Verify,
    Plan,
    Render,
}
impl Engine {
    /// Whether another ordinary verification slice can make immediate progress.
    pub fn verification_ready(&self) -> bool {
        self.queue.front().is_some_and(|entry| {
            !self.store.pressure_admission_paused() && self.pending.can_admit(&entry.event)
        })
    }
    /// Called away from socket callbacks. At most 32 verifications per slice.
    pub fn tick(&mut self, now: u64) {
        self.tick_observed(now, |_| {});
    }
    /// Return whether verification recovery or rendering still needs another short turn.
    pub fn tick_observed(&mut self, now: u64, mut observe: impl FnMut(TickPhase)) -> bool {
        self.previews.tick(now);
        let revision = self.store.revision();
        self.advance_visibility_clock(now);
        let first = self.pending.len();
        self.network
            .note_outbox
            .flush_cache_writes(&self.store, &mut self.pending);
        let accepted = first..self.pending.len();
        let was_verifying = self.network.verifying;
        let pressured = self.store.pressure_admission_paused();
        // A large diagnostic at the head must never stall a smaller ordinary
        // delivery behind it during storage backpressure.
        if self.queue.front().is_some_and(|q| q.diagnostic()) && !self.verification_ready() {
            self.yield_care_queue();
        }
        let mut new_preview_note = false;
        let notifications = if self.verification_ready() {
            let mut lanes = self.notification_indices();
            lanes.extend(self.visible_indices(&lanes));
            lanes.sort_unstable(); // Ascending order keeps the removal offset below exact.
            lanes
        } else {
            vec![]
        };
        for attempt in 0..VERIFY_SLICE_LIMIT {
            let blocked = pressured
                || self
                    .queue
                    .front()
                    .is_some_and(|entry| !self.pending.can_admit(&entry.event));
            let index = if blocked {
                if attempt != 0 {
                    break;
                }
                let Some(index) = self.pressure_control() else {
                    break;
                };
                index
            } else {
                // Earlier removals always precede this ordered selection. A candidate
                // cannot bypass persistence admission or the pressure-control lane.
                notifications
                    .get(attempt)
                    .map(|index| index - attempt)
                    .filter(|index| {
                        self.queue
                            .get(*index)
                            .is_some_and(|entry| self.pending.can_admit(&entry.event))
                    })
                    .unwrap_or(0)
            };
            let Some(q) = self.dequeue(index) else {
                break;
            };
            let diagnostic = q.diagnostic();
            let e = q.event;
            let confirm = |network: &mut network::Network| {
                if q.wire.is_some() {
                    network.confirm_page_event(&q.relay, &e);
                }
                for (relay, _) in &q.copies {
                    network.confirm_page_event(relay, &e);
                }
            };
            let known = self
                .store
                .lease(&e.id)
                .is_some_and(|known| known.matches(&e));
            let valid = known || self.verifier.verify_ref(&e).is_ok();
            self.network
                .care_verified(&self.store, q.sequence, &e, valid, now);
            if diagnostic {
                continue;
            }
            if known {
                confirm(&mut self.network);
                self.network.observe_verified(&q.relay, &e, now);
                self.relay_served(&q.relay, &e.id);
                self.network.observed_receipt(
                    q.observation,
                    fetch_records::Outcome::Duplicate,
                    Some(0),
                    false,
                );
                continue;
            }
            if valid {
                self.verified += 1;
                confirm(&mut self.network);
                self.network.event(&q.relay, &e, now);
                if let Some(nested) = lava89_protocol::verified_nested_repost(&e) {
                    self.insert_verified(nested, Some(&q.relay));
                }
                self.read_contexts.changed(&e);
                let timeline_note = matches!(e.kind, 1 | 6 | 42 | 1068 | 1111);
                let (outcome, lease) = self.store.insert_leased(e, Some(&q.relay));
                use crate::store::Inserted;
                self.note_napplet_revision(&outcome, lease.as_ref());
                self.sound_arrival(q.live, &outcome, lease.as_ref());
                let admitted = matches!(outcome, Inserted::New | Inserted::Replaced);
                let stored = admitted
                    .then(|| lease.as_ref().map(|l| l.wire_bytes as u64))
                    .flatten()
                    .or(Some(0));
                self.network.observed_receipt(
                    q.observation,
                    match outcome {
                        Inserted::New | Inserted::Replaced => fetch_records::Outcome::Ok,
                        Inserted::Duplicate | Inserted::Stale => fetch_records::Outcome::Duplicate,
                        _ => fetch_records::Outcome::Rejected,
                    },
                    stored,
                    admitted,
                );
                new_preview_note |= timeline_note && lease.is_some();
                let invalid = matches!(
                    outcome,
                    Inserted::InvalidExpiration
                        | Inserted::InvalidEncoding
                        | Inserted::InvalidMetadata
                );
                if invalid {
                    self.record_invalid_delivery(&q.relay, q.wire.as_deref(), q.sequence);
                }
                if q.relay != "cache"
                    && !invalid
                    && outcome != Inserted::Expired
                    && let Some(lease) = lease
                {
                    self.pending.push_lease(lease);
                }
                for v in self.views.values_mut() {
                    v.dirty = true;
                }
            } else {
                self.network.observed_receipt(
                    q.observation,
                    fetch_records::Outcome::Rejected,
                    Some(0),
                    false,
                );
                self.rejected += 1;
                self.record_invalid_delivery(&q.relay, q.wire.as_deref(), q.sequence);
            }
        }
        if self
            .queue
            .iter()
            .any(|entry| !entry.diagnostic() && entry.relay.starts_with("ws"))
        {
            self.network
                .ingress
                .record(now, |bucket| bucket.queue_busy = true);
        }
        self.pending.recheck_accepted_notes(accepted, &self.store);
        observe(TickPhase::Verify);
        self.trim_store();
        self.network.verifying = self.queue.iter().any(|q| !q.diagnostic());
        self.network.profiles_changed |= was_verifying && !self.network.verifying;
        self.write_signed_first(now);
        let answered = self.plan_answers(now, revision);
        self.resume_signed_notes(now);
        self.network.tick_with_store(now, Some(&self.store));
        self.resume_channel_actions(now);
        self.resume_emoji_edits(now);
        if self.plan_changes(now) || answered {
            for v in self.views.values_mut() {
                v.dirty = true;
            }
        }
        self.settle_client_info(now);
        self.settle_emoji_history(now);
        self.settle_activity(now);
        let flush = self.flush_due(now);
        if flush {
            self.refresh_history_horizons();
        }
        self.refill_history(now);
        self.zap_tick(now);
        for v in self.views.values_mut() {
            v.dirty |= v.source_exhausted
                != history::known_end(&self.network, &self.store, v, self.cached_history_complete);
        }
        self.expire_signing(now);
        observe(TickPhase::Plan);
        let global = self.global_draw_due(now, flush);
        if flush {
            self.last_flush = now;
        }
        if flush || global || new_preview_note {
            let subs: Vec<_> = self
                .views
                .iter()
                .filter(|(_, v)| {
                    v.visible
                        && v.dirty
                        && match v.query.source {
                            protocol::Source::Global => global,
                            protocol::Source::Home | protocol::Source::TheirHome => {
                                flush
                                    || new_preview_note
                                        && v.rows.is_empty()
                                        && v.time_window.is_none()
                            }
                            _ => flush,
                        }
                })
                .map(|(id, _)| id.clone())
                .collect();
            for sub in subs {
                self.render(&sub, false);
                observe(TickPhase::Render);
            }
        }
        let dirty = self.views.values().any(|view| view.visible && view.dirty);
        !self.queue.is_empty() || self.pace.due || dirty
    }
}

#[cfg(test)]
#[path = "tick_preview_test.rs"]
mod preview_tests;
#[cfg(test)]
#[path = "pressure_recovery_test.rs"]
mod tests;
