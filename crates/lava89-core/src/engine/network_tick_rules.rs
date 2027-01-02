//! Which requests a full relay lets share, take or keep a slot, and which filters stay live or count.
use super::*;
use crate::kinds::{CHANNEL_COUNTS, MIXED_COUNTS, NOTE_COUNTS};
// Completed passive heads yield to initial account records. A visible member
// retains the view's priority, even when sharing the same notification request.
pub(super) fn notification_watch(r: &Request) -> bool {
    r.members.len() == 1 && has_notification_watch(r)
}
// A visible co-owner exempts this request from resting. It still occupies
// a watch slot when another background account wants to displace it.
pub(super) fn has_notification_watch(r: &Request) -> bool {
    let Some([account]) = r.page_filter.tags.get("p").map(Vec::as_slice) else {
        return false;
    };
    lava89_protocol::is_pubkey(account)
        && r.members
            .iter()
            .any(|member| member.strip_prefix("~notifications:") == Some(account.as_str()))
}
/// A follow, mute or other list edit's read of the account's list: the edit waits on it (at most 20 s), so on a full
/// relay it may take the slot of an answered request, skips a rotated-out watch's rest, and keeps its own slot until
/// the edit settles.
pub(super) fn edit_read(r: &Request) -> bool {
    r.members.iter().any(|m| m.starts_with("~list-action:"))
}
/// Whether `q` also reads an author and kind `r` reads.
pub(super) fn reads_same_list(r: &Request, q: &Request) -> bool {
    let overlap = |a: &Option<Vec<String>>, b: &Option<Vec<String>>| {
        a.as_ref()
            .is_none_or(|a| b.as_ref().is_none_or(|b| a.iter().any(|x| b.contains(x))))
    };
    let kinds = match (&r.filter.kinds, &q.filter.kinds) {
        (Some(a), Some(b)) => a.iter().any(|k| b.contains(k)),
        _ => true,
    };
    kinds && overlap(&r.filter.authors, &q.filter.authors)
}
pub(super) fn visible_profile(r: &Request) -> bool {
    r.priority <= 3
        && r.filter.kinds.as_deref() == Some(&[0])
        && !r.members.contains("~account-discovery")
}
pub(in super::super) fn filter_live(f: &NostrFilter) -> bool {
    f.ids.is_none()
        && f.until.is_none()
        && f.kinds.as_ref().is_some_and(|ks| {
            ks.iter().any(|k| {
                matches!(
                    k,
                    1 | 5
                        | 6
                        | 7
                        | 41
                        | 42
                        | 1059
                        | 1311
                        | 9735
                        | 10002
                        | 10005
                        | 10050
                        | 10063
                        | 30311
                )
            })
        })
}
pub(in super::super) fn counts_filter(f: &NostrFilter) -> bool {
    f.tags.contains_key("e")
        && matches!(
            f.kinds.as_deref(),
            Some(NOTE_COUNTS | CHANNEL_COUNTS | MIXED_COUNTS | [6, 7, 16])
        )
}
// Slots rotate between channels, follow and live watches; an evicted answered watch outlasts a finite burst.
pub(super) const ROTATION_REST_MS: u64 = 60_000;
pub(super) const EVICTION_REST_MS: u64 = 5_000;
pub(super) fn slot_sharing(r: &Request) -> bool {
    r.members.iter().any(|m| {
        m.starts_with("~dm:") || m.starts_with("~dm-legacy:") || m.starts_with("~dm-list:")
    }) || r.list_watch
        || r.filter.kinds.as_ref().is_some_and(|ks| {
            ks.iter()
                .any(|k| matches!(k, 5 | 40 | 41 | 42 | 1311 | 10005 | 30311))
        })
}
