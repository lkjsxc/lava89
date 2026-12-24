//! Subscription-count refusals are distinct from rate backoff. A relay can
//! continue serving its existing slots while the next capacity probe rests.
use super::*;

const CAPACITY_REST_MS: u64 = 30_000;

fn rate_wording(lower: &str) -> bool {
    [
        "subscriptions per ",
        "subscription requests per ",
        "subscription rate",
        "subscriptions/",
    ]
    .iter()
    .any(|phrase| lower.contains(phrase))
}

pub(super) fn read_rate_limited(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    quality::limited(message)
        || lower.contains("rate limit")
        || lower.contains("too many subscription requests")
        || rate_wording(&lower)
}

pub(super) fn subscription_limit(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    // Explicit count terminology, not subscription rate, filter or page limits.
    if rate_wording(&lower) || lower.starts_with("auth-required:") {
        return false;
    }
    [
        "too many subscriptions",
        "too many concurrent subscriptions",
        "maximum subscriptions",
        "max subscriptions",
        "max_subscriptions",
        "maximum number of subscriptions",
        "subscription count limit",
        "subscription limit reached",
        "subscription limit exceeded",
        "limit of subscriptions",
        "concurrent subscription limit",
    ]
    .iter()
    .any(|phrase| lower.contains(phrase))
}

// NOTICE has no structured subscription ID in NIP-01. Only recognize an
// explicit leading scope, never search arbitrary prose for a live wire ID.
pub(super) fn notice_wire(message: &str) -> Option<&str> {
    let (prefix, body) = message.split_once(':')?;
    let scope = if ["rate-limited", "error", "restricted"]
        .iter()
        .any(|p| prefix.eq_ignore_ascii_case(p))
    {
        body.trim_start().split_once(':')?.0
    } else {
        prefix
    };
    let (kind, id) = scope.split_once(' ')?;
    if !(kind.eq_ignore_ascii_case("req") || kind.eq_ignore_ascii_case("subscription")) {
        return None;
    }
    (!id.is_empty() && !id.contains(char::is_whitespace)).then_some(id)
}

// Relative snapshot/restore: roll the bounded cap forward without saving a host clock.
fn advance_capacity(cap: usize, retry: u64, elapsed: u64) -> Option<(usize, u64)> {
    let retry = retry.min(CAPACITY_REST_MS);
    let cap = cap.min(8);
    let (cap, retry) = if elapsed < retry {
        (cap, retry - elapsed)
    } else {
        let elapsed = elapsed - retry;
        (
            cap + 1 + (elapsed / CAPACITY_REST_MS).min(8) as usize,
            CAPACITY_REST_MS - elapsed % CAPACITY_REST_MS,
        )
    };
    (cap < 8).then_some((cap, retry))
}

impl Relay {
    pub(super) fn capacity_snapshot(&self, now: u64) -> Option<(usize, u64)> {
        let (cap, retry) = self.capacity?;
        advance_capacity(cap, retry.saturating_sub(now), now.saturating_sub(retry))
    }

    pub(super) fn restore_capacity(&mut self, saved: Option<(usize, u64)>, now: u64, elapsed: u64) {
        self.capacity = saved
            .and_then(|(cap, retry)| advance_capacity(cap, retry, elapsed))
            .map(|(cap, retry)| (cap, now.saturating_add(retry)));
    }

    pub(super) fn slot_cap(&self, now: u64) -> usize {
        let configured = self.max_reqs.clamp(1, 8);
        let Some((accepted, retry)) = self.capacity else {
            return configured;
        };
        let recovered = if now < retry {
            0
        } else {
            1 + ((now - retry) / CAPACITY_REST_MS).min(8) as usize
        };
        configured.min(accepted.saturating_add(recovered))
    }
}

impl Network {
    /// A caller-owned library watch past its EOSE stays open without holding a
    /// read slot, until the relay itself refuses more subscriptions.
    pub(super) fn standing(&self, r: &Request) -> bool {
        r.purpose == "library"
            && r.live
            && r.eose
            && self
                .relays
                .get(&r.relay)
                .is_some_and(|peer| peer.capacity.is_none())
    }

    pub(super) fn current_wire(&self, relay: &str, wire: &str) -> bool {
        self.requests
            .values()
            .any(|r| r.relay == relay && r.wire_id == wire && r.sent)
            || self
                .receipts
                .values()
                .any(|r| r.checks.get(relay).is_some_and(|(id, _)| id == wire))
    }

    pub(super) fn capacity_closed(
        &mut self,
        relay: &str,
        wire: &str,
        message: &str,
        now: u64,
        notice: bool,
        bytes: usize,
    ) {
        self.observe_end(
            relay,
            wire,
            now,
            super::super::fetch_records::Outcome::RelayClosed,
            bytes,
        );
        // A scoped NOTICE is not a protocol CLOSE; explicitly retire that wire.
        // CLOSED already released it on the relay. No redundant CLOSE needed.
        self.release_delivery_check(relay, wire);
        for r in self
            .requests
            .values_mut()
            .filter(|r| r.relay == relay && r.wire_id == wire && r.sent)
        {
            r.sent = false;
            r.eose = false;
            r.complete = false;
            r.ready_at = now.saturating_add(100);
        }
        if notice {
            self.send(relay, json!(["CLOSE", wire]));
        }
        let accepted = self.open_wires().get(relay).copied().unwrap_or(0);
        if let Some(peer) = self.relays.get_mut(relay) {
            let cap = accepted.min(peer.slot_cap(now));
            peer.capacity = Some((cap, now.saturating_add(CAPACITY_REST_MS)));
            peer.last_error = Some(message.chars().take(512).collect());
            peer.last_closed = Some(now);
        }
        self.profiles_changed = true;
        self.quality_revision = self.quality_revision.wrapping_add(1);
    }
}
