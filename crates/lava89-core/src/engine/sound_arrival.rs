//! The first verified store admission from an answered current live wire only.
use super::*;
use crate::store::{Inserted, compact::Lease};

impl Engine {
    pub(super) fn sound_arrival(&mut self, live: bool, outcome: &Inserted, lease: Option<&Lease>) {
        if live
            && matches!(outcome, Inserted::New)
            && let Some(event) = lease
        {
            if event.kind == 1059 {
                let now = self.network.now;
                self.sound_dm
                    .retain(|_, at| now.saturating_sub(*at) < 30_000);
                if self.sound_dm.len() < 128 {
                    self.sound_dm.insert(event.id_hex(), now);
                }
            } else if matches!(event.kind, 1 | 6 | 7 | 16 | 42 | 1111 | 9321 | 9735) {
                self.outgoing
                    .push(Output::LiveArrival { id: event.id_hex() });
            }
        }
    }
    /// Consume the short-lived arrival marker only after authenticated DM decryption.
    pub fn take_live_dm(&mut self, id: &str, now: u64) -> bool {
        self.sound_dm
            .remove(id)
            .is_some_and(|at| now.saturating_sub(at) < 30_000)
    }
}
