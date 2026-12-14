//! The reader's NIP-52 answers on their way out. Only `calendar-rsvp` makes
//! one (a raw applet kind 31925 is refused before signing). One answer per
//! account and event address is in hand at a time: a second waits for the first
//! to settle (`rsvp-pending`). A signed answer must still be built on the same
//! `rsvp::Base` and sort before it (`stale-rsvp`); an answer that arrived
//! meanwhile, from a relay or another device, wins. The store keeps the new
//! answer only after a relay accepts it, so a refusal, a signer error, no
//! route, the publication limit or silence leaves the previous answer standing.
//! An accepted answer that the store then does not keep as the reader's
//! current one, because a newer revision reached it first, keeps its delivery
//! but fails as `superseded-rsvp`; one already stored from a relay's echo is a
//! success. A relay that took it without saying so still serves it later, and
//! that copy is stored like any other.
use super::Engine;
use super::calendar_events::rsvp;
use super::protocol::Output;
use super::publication_plan::Destination;
use lava89_protocol::NostrEvent;
use std::collections::BTreeMap;

/// Answers in flight across every account.
const FLIGHTS: usize = 64;
/// How long a flight holds its address: the publication wait and its readback.
const HOLD_MS: u64 = 150_000;

pub(super) struct Flight {
    req: String,
    account: String,
    address: String,
    event: NostrEvent,
    until: u64,
}
pub(super) type Flights = BTreeMap<String, Flight>;

impl Engine {
    /// An answer by `account` to the address in `tags` is being signed or sent.
    pub(super) fn rsvp_busy(&mut self, account: &str, tags: &[Vec<String>], now: u64) -> bool {
        let Some(address) = rsvp::address_of(tags) else {
            return false;
        };
        self.rsvp_flights.retain(|_, f| now < f.until);
        self.rsvp_flights
            .values()
            .any(|f| f.account == account && f.address == address)
            || self.signing.values().any(|s| {
                s.event.kind == rsvp::KIND
                    && s.event.pubkey == account
                    && rsvp::address_of(&s.event.tags) == Some(address)
            })
    }

    /// Send a signed answer without storing it; `base` is the key of the
    /// `rsvp::Base` it was built on.
    pub(super) fn publish_rsvp(
        &mut self,
        req: String,
        event: NostrEvent,
        base: Option<String>,
        routes: Vec<Destination>,
        now: u64,
    ) {
        let Some(address) = rsvp::own(&event).map(str::to_owned) else {
            self.error(Some(req), "rejected");
            return;
        };
        let current = rsvp::Base::read(&self.store, &event.pubkey, &address);
        if base.as_deref() != Some(current.key().as_str()) || !current.followed_by(&event) {
            self.error(Some(req), "stale-rsvp");
            return;
        }
        self.rsvp_flights.retain(|_, f| now < f.until);
        if self.rsvp_flights.len() >= FLIGHTS || !self.network.can_stage_publication(&event.id) {
            self.error(Some(req), "publication-limit");
            return;
        }
        let id = event.id.clone();
        let account = event.pubkey.clone();
        self.rsvp_flights.insert(
            id.clone(),
            Flight {
                req: req.clone(),
                account: account.clone(),
                address,
                event: event.clone(),
                until: now.saturating_add(HOLD_MS),
            },
        );
        self.replan(now);
        if !self
            .network
            .stage_publication(req, event, routes, now, account)
        {
            self.rsvp_flights.remove(&id);
            return;
        }
        self.network.tick(now);
        self.replan(now);
    }

    /// Store each answer a relay accepted and fail one the store did not keep
    /// as the reader's current answer; release every settled flight.
    pub(super) fn settle_rsvps(&mut self, outputs: &mut [Output]) {
        if self.rsvp_flights.is_empty() {
            return;
        }
        let mut changed = false;
        for output in outputs.iter_mut() {
            match output {
                Output::Result {
                    id: Some(id),
                    error,
                    deliveries,
                    ..
                } => {
                    let Some(flight) = self.rsvp_flights.remove(id.as_str()) else {
                        continue;
                    };
                    let Some(relay) = deliveries
                        .iter()
                        .find(|d| d.state == "accepted")
                        .filter(|_| error.is_none())
                        .map(|d| d.relay.clone())
                    else {
                        continue;
                    };
                    let (inserted, lease) =
                        self.store.insert_leased(flight.event.clone(), Some(&relay));
                    if let Some(lease) = lease {
                        self.pending.push_lease(lease);
                    }
                    if matches!(
                        inserted,
                        crate::store::Inserted::New | crate::store::Inserted::Replaced
                    ) {
                        self.read_contexts.changed(&flight.event);
                        changed = true;
                    }
                    // Stored now or by an earlier echo, it must be the current answer.
                    let base = rsvp::Base::read(&self.store, &flight.account, &flight.address);
                    if !base.is(&flight.event) {
                        *error = Some("superseded-rsvp".into());
                    }
                }
                Output::Error { req: Some(req), .. } => {
                    self.rsvp_flights.retain(|_, f| &f.req != req);
                }
                _ => {}
            }
        }
        if changed {
            self.invalidate();
            // Send the stored answer before the result clears the tab's pending choice.
            let visible: Vec<String> = self
                .views
                .iter()
                .filter(|(_, view)| view.visible && view.dirty)
                .map(|(sub, _)| sub.clone())
                .collect();
            for sub in visible {
                self.render(&sub, false);
            }
        }
    }
}
