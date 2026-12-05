use super::*;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WireTiming {
    first_event: Option<u64>,
    last_event: Option<u64>,
    events: u32,
    first_ok: Option<u64>,
    last_ok: Option<u64>,
    accepted: Option<bool>,
}

impl Network {
    // At most one timing entry per attempted destination of each of the last 32 plans.
    pub(in crate::engine) fn record_post_wire(
        &mut self,
        id: &str,
        relay: &str,
        now: u64,
        ok: Option<bool>,
    ) {
        let Some(record) = self.publication_history.iter_mut().rev().find(|r| {
            r.id == id
                && crate::kinds::durable_composer(r.kind)
                && r.deliveries.iter().any(|d| d.url == relay)
        }) else {
            return;
        };
        let time = record.timing.entry(relay.into()).or_default();
        if let Some(accepted) = ok {
            if time.events > 0 {
                time.first_ok.get_or_insert(now);
                time.last_ok = Some(now);
                time.accepted = Some(accepted);
            }
        } else {
            time.first_event.get_or_insert(now);
            time.last_event = Some(now);
            time.events = time.events.saturating_add(1);
        }
    }
}
