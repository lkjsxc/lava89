//! Admission gates before dispatch to feature handlers.
use super::*;
impl Host {
    pub(in crate::worker) fn receive(&mut self, id: u64, input: W, stamp: sign_trace::Stamp) {
        if self.stopped || avatars::input(self, id, &input) || storage::input(self, id, &input) {
            return;
        }
        if matches!(&input, W::Detach | W::Heartbeat { .. }) || account_failure::failed(self) {
            account_failure::input(self, id, input);
            return;
        }
        if !self.loaded {
            if self.startup.len() < 256 {
                self.startup.push((id, input, stamp));
            } else {
                account_failure::input(self, id, input);
            }
            return;
        }
        if note_outbox::key(&input).is_some() {
            return note_outbox::admit(self, id, input, stamp);
        }
        self.admitted(id, input, stamp);
    }
}
