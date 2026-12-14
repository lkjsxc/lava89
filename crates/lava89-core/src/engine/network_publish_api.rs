use super::*;
impl Network {
    pub fn publish(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<crate::engine::publication_plan::Destination>,
        now: u64,
    ) {
        let account = if event.kind == 1059 {
            String::new()
        } else {
            event.pubkey.clone()
        };
        self.publish_as(req, event, routes, now, account);
    }

    /// Gift wraps require their original sender; their event pubkey is ephemeral.
    pub fn publish_as(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<crate::engine::publication_plan::Destination>,
        now: u64,
        account: String,
    ) {
        self.stage_publication(req, event, routes, now, account);
        self.tick(now);
    }
}
