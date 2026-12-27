//! What only the zapped event itself can tell of a receipt: whom its zaps pay, its address and its kind.
use super::{Failure, Result, Target, TrustedReceipt, target};
use crate::store::Store;
use lava89_nips::{
    address::Coordinate,
    event::{Event, values},
    live,
    zap::ZapRequest,
};

/// Whether the event is here and agrees with the request: false while it is not here, an error when it disagrees.
pub(super) fn fits(
    store: &Store,
    value: &Target,
    request: &Event,
    details: &ZapRequest,
) -> Result<bool> {
    let plan = match target(store, value) {
        Err(Failure::NotFound) => return Ok(false),
        plan => plan?,
    };
    let event = plan.revision.as_ref().and_then(|id| store.get(id));
    let pays = |key: &str| {
        plan.recipients
            .iter()
            .any(|r| r.pubkey == key && r.weight > 0)
    };
    // A service often publishes a stream for the person on air: the stream names its host and the host's own provider
    // names the payment, so the two agree.
    let hosts = |key: &str| {
        event
            .as_ref()
            .filter(|e| e.kind == u64::from(live::ACTIVITY))
            .and_then(|e| live::parse(&e.tags))
            .is_some_and(|a| a.host().is_some_and(|h| h.pubkey == key))
    };
    let address = match (&details.address, &event) {
        (None, _) => true,
        (Some(address), Some(event)) => {
            super::event(event).is_ok_and(|e| Coordinate::of(&e.data).as_ref() == Ok(address))
        }
        (Some(_), None) => false,
    };
    let kind = plan.kind.map(|k| k.to_string());
    let mut kinds = values(&request.data.tags, "k").peekable();
    let kind = kinds.peek().is_none() || kinds.any(|k| Some(k) == kind.as_deref());
    let paid = pays(&details.recipient) || hosts(&details.recipient);
    if paid && address && kind {
        Ok(true)
    } else {
        Err(Failure::Rejected)
    }
}
/// Holds an accepted receipt against its event, now that it is here. The provider vouched for the payment already and
/// is not asked again: it may have changed since.
pub(super) fn settle(store: &Store, value: &TrustedReceipt) -> Result<bool> {
    let Some(request) = value.request(store) else {
        return Ok(false);
    };
    let details = ZapRequest::parse(&request).map_err(|_| Failure::Rejected)?;
    fits(store, &value.target, &request, &details)
}
