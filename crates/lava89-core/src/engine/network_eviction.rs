//! A transmitted REQ is a unit of eviction: prefer disposable, cheap wires.
use super::{BTreeMap, Request, filter_to_value};
use std::cmp::Reverse;

// Protect every logical member of a shared envelope, especially visible live
// subscriptions whose large author filters are expensive to retransmit.
pub(super) fn loss(
    requests: &BTreeMap<String, Request>,
    victim: &Request,
) -> (Reverse<u8>, usize, bool, usize, u64) {
    let mut priority = u8::MAX;
    let mut unfinished = 0;
    let mut live = false;
    let mut bytes = 0;
    let mut weight = 0_u64;
    for member in requests.values().filter(|member| {
        member.sent && member.relay == victim.relay && member.wire_id == victim.wire_id
    }) {
        priority = priority.min(member.priority);
        unfinished += usize::from(!member.page_eose);
        live |= member.live;
        bytes += filter_to_value(&member.filter).to_string().len();
        weight = weight.saturating_add(member.weight.min(1_000_000));
    }
    (Reverse(priority), unfinished, live, bytes, weight)
}

// An owed first page may borrow an answered envelope, never a partial sibling.
pub(super) fn answered_wire(requests: &BTreeMap<String, Request>, victim: &Request) -> bool {
    requests
        .values()
        .filter(|member| {
            member.sent && member.relay == victim.relay && member.wire_id == victim.wire_id
        })
        .all(|member| member.eose)
}

// CLOSE retires the whole wire. A focused head can borrow a silent first
// attempt after the link's ordinary first-event grace. Keep partial answers
// (including an unverified sibling's frames) and give a replay time to finish.
pub(super) fn protects_wire(
    requests: &BTreeMap<String, Request>,
    victim: &Request,
    now: u64,
    stall_grace: Option<u64>,
) -> bool {
    let mut expensive = false;
    let mut silent_first_attempt =
        stall_grace.is_some_and(|ms| now.saturating_sub(victim.sent_at) >= ms);
    for member in requests.values().filter(|member| {
        member.sent && member.relay == victim.relay && member.wire_id == victim.wire_id
    }) {
        if member.priority == 0 && !member.eose {
            return true;
        }
        // The age grant holds only an unfinished page, and only its current
        // bounded attempt. A silent wire still yields after the first-event grace.
        if !member.page_eose
            && now < member.fair_until.min(member.deadline)
            && (!member.received.is_empty()
                || now.saturating_sub(member.sent_at) < stall_grace.unwrap_or(1500))
        {
            return true;
        }
        silent_first_attempt &= member.first_attempt && member.received.is_empty();
        expensive |= !member.page_eose
            && now.saturating_sub(member.sent_at) < 9000
            && (member.filter.ids.is_some()
                || (member.filter.kinds.as_deref() == Some(&[3])
                    && member.filter.tags.contains_key("p")));
    }
    expensive && !silent_first_attempt
}
