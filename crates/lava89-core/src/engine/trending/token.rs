use super::{service::Replies, types::*};
use crate::engine::wire::Output;
pub(super) struct Token {
    pub owner: u64,
    pub req: String,
    pub generation: u64,
    pub epoch: u64,
    pub as_of_s: u64,
}
impl Token {
    // Fixed protocol has no progress stream: started 1, snapshot 2,
    // terminal 3 (including early exits), optional revocation 4.
    pub(super) fn send(&self, out: &mut Replies, sequence: u32, update: Update) {
        let state = State {
            req: self.req.clone(),
            generation: self.generation.to_string(),
            account_epoch: self.epoch.to_string(),
            sequence,
            as_of_s: self.as_of_s,
            update,
        };
        out.push((
            self.owner,
            Output::Trending(Box::new(Message::State(state))),
        ));
    }
    pub(super) fn invalidate(self, out: &mut Replies) {
        let revoked = Invalidated {
            req: self.req,
            generation: self.generation.to_string(),
            account_epoch: self.epoch.to_string(),
            sequence: 4,
            reason: Reason::Invalidated,
        };
        out.push((
            self.owner,
            Output::Trending(Box::new(Message::Invalidated(revoked))),
        ));
    }
    pub(super) fn finish(&self, out: &mut Replies, outcome: Outcome, coverage: Coverage) {
        self.send(out, 3, Update::Finished { outcome, coverage });
    }
}
