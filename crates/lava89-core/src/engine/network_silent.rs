//! Silent live wires. A quiet subscription is normal; a dead socket is not.
//! A socket silent for SOCKET_SILENCE_MS is reconnected (publish slots), which
//! replays every wire. Before that, KEEPALIVE_MS asks the relay's smallest
//! silent wire again; its answer proves the socket for all the others. Any
//! wire silent for LONG_MS is still asked again, since a relay may drop one
//! subscription without CLOSED.
use super::*;

const KEEPALIVE_MS: u64 = lifecycle::SOCKET_SILENCE_MS * 3 / 4;
const LONG_MS: u64 = 15 * 60_000;

impl Network {
    pub(super) fn close_silent_wires(&mut self, now: u64) {
        // Per wire: (a live member is silent, any member was heard, all silent
        // past LONG_MS, filter size).
        let mut wires: BTreeMap<(String, String), (bool, bool, bool, usize)> = BTreeMap::new();
        for r in self.requests.values().filter(|r| r.sent) {
            let quiet = now.saturating_sub(r.last_rx);
            let wire = wires
                .entry((r.relay.clone(), r.wire_id.clone()))
                .or_insert((false, false, true, 0));
            if quiet <= KEEPALIVE_MS {
                wire.1 = true;
            } else if r.live {
                wire.0 = true;
            }
            wire.2 &= quiet > LONG_MS;
            wire.3 = wire.3.saturating_add(want_key::key(&r.filter).len());
        }
        let mut silent: Vec<_> = wires
            .into_iter()
            .filter(|(_, (live, heard, _, _))| *live && !*heard)
            .map(|(key, (_, _, long, size))| (size, key, long))
            .collect();
        silent.sort();
        let mut probed = BTreeSet::new();
        let mut stale = Vec::new();
        for (_, (relay, wire), long) in silent {
            let socket_quiet = self
                .relays
                .get(&relay)
                .is_some_and(|r| now.saturating_sub(r.last_rx) > KEEPALIVE_MS);
            if long || (socket_quiet && probed.insert(relay.clone())) {
                stale.push((relay, wire));
            }
        }
        for (relay, wire) in stale {
            for r in self
                .requests
                .values_mut()
                .filter(|r| r.relay == relay && r.wire_id == wire)
            {
                r.eose = false;
                r.last_rx = now;
            }
            self.close_group(&relay, &wire);
        }
    }
}
