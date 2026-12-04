use crate::engine::{Engine, protocol::Output};

impl Engine {
    /// Retry the same verified publication. A superseded list cannot replace its newer revision.
    pub fn retry_action_window(
        &mut self,
        req: String,
        account: &str,
        id: &str,
        now: u64,
    ) -> Result<(), &'static str> {
        let event = self.store.get(id).ok_or("not-found")?;
        if event.pubkey != account {
            return Err("not-author");
        }
        match event.kind {
            5 => {}
            3 | 10000 | 10001 | 10003 | 10030 => {
                if self
                    .store
                    .replaceable(account, event.kind)
                    .is_none_or(|head| head.id != id)
                {
                    return Err("stale-list");
                }
            }
            _ => return Err("unsupported"),
        }
        if !self.network.can_stage_publication(id) {
            return Err("list-edit-pending");
        }
        let routes = self.publication_routes(&event);
        self.outgoing.push(Output::PublishSigned {
            req: req.clone(),
            id: id.into(),
        });
        self.network.publish(req, (*event).clone(), routes, now);
        Ok(())
    }
}
