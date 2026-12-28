//! Safe physical unions: retain independent filters, limits and logical ownership.
use super::*;
use crate::{engine::settings::PrivateLists, store::Store};

pub(super) fn allowed(
    filter: &NostrFilter,
    members: &BTreeSet<String>,
    queries: &BTreeMap<String, &Query>,
    store: &Store,
    private: &PrivateLists,
) -> bool {
    filter.ids.is_none()
        && filter.until.is_none()
        && filter.search.is_none()
        && filter.kinds.as_ref().is_some_and(|ks| {
            !ks.is_empty()
                && ks
                    .iter()
                    // 30023: articles share the Home/profile note envelope.
                    .all(|k| matches!(k, 1 | 6 | 7 | 16 | 41 | 42 | 1068 | 1111 | 9735 | 30023))
        })
        && members.iter().all(|member| {
            queries.get(member).is_some_and(|q| {
                (!member.starts_with('~')
                    || crate::engine::discovery::notification_watch(member, q))
                    && matches!(
                        q.source,
                        Source::Home
                            | Source::TheirHome
                            | Source::Global
                            | Source::Profile
                            | Source::Thread
                            | Source::Notifications
                            | Source::Hashtag
                            | Source::Relay
                            | Source::Channel
                    )
                    && crate::engine::public_reads::allowed(store, private, q)
            })
        })
}

fn prefixes(a: &Option<Vec<String>>, b: &Option<Vec<String>>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a
            .iter()
            .any(|x| b.iter().any(|y| x.starts_with(y) || y.starts_with(x))),
        (Some(a), None) | (None, Some(a)) => !a.is_empty(),
        (None, None) => true,
    }
}

/// Conservative set intersection. An overlap permits batching, never quota subsumption.
pub(super) fn overlaps(a: &NostrFilter, b: &NostrFilter) -> bool {
    if !prefixes(&a.ids, &b.ids) || !prefixes(&a.authors, &b.authors) {
        return false;
    }
    if let (Some(a), Some(b)) = (&a.kinds, &b.kinds)
        && !a.iter().any(|k| b.contains(k))
    {
        return false;
    }
    if a.since.unwrap_or(0).max(b.since.unwrap_or(0))
        > a.until.unwrap_or(u64::MAX).min(b.until.unwrap_or(u64::MAX))
    {
        return false;
    }
    !a.tags.iter().any(|(tag, values)| {
        b.tags
            .get(tag)
            .is_some_and(|other| !values.iter().any(|v| other.contains(v)))
    })
}

/// Expand only public live sibling selectors along a single selector dimension.
/// Keep each filter in the REQ: combining values would change newest-N quotas.
pub(super) fn related(a: &NostrFilter, b: &NostrFilter) -> bool {
    a.ids.is_none()
        && b.ids.is_none()
        && a.search.is_none()
        && b.search.is_none()
        && a.until.is_none()
        && b.until.is_none()
        && a.since == b.since
        && a.kinds == b.kinds
        && a.authors.is_some() == b.authors.is_some()
        && a.authors.as_ref().is_none_or(|v| !v.is_empty())
        && b.authors.as_ref().is_none_or(|v| !v.is_empty())
        && a.tags.keys().eq(b.tags.keys())
        && a.tags
            .values()
            .chain(b.tags.values())
            .all(|v| !v.is_empty())
        && usize::from(a.authors != b.authors)
            + a.tags
                .iter()
                .filter(|(k, v)| b.tags.get(*k) != Some(*v))
                .count()
            == 1
}

impl Network {
    /// A dropped member leaves an immutable selector on a surviving public wire.
    /// Do not accept its orphan traffic or reuse its page evidence on re-open.
    pub(super) fn release_members(&mut self, removed: Vec<Request>) {
        let mut empty = BTreeSet::new();
        for r in removed.into_iter().filter(|r| r.sent) {
            let key = (r.relay, r.wire_id);
            if self
                .requests
                .values()
                .any(|q| q.sent && q.relay == key.0 && q.wire_id == key.1)
            {
                if r.live && r.union_safe {
                    self.detached_selectors
                        .entry(key)
                        .or_default()
                        .insert(want_key::key(&r.page_filter));
                }
            } else {
                empty.insert(key);
            }
        }
        for (relay, wire) in empty {
            self.close_group(&relay, &wire);
        }
        // Each entry belongs to an active physical envelope (at most eight filters).
        self.detached_selectors.retain(|(relay, wire), _| {
            self.requests
                .values()
                .any(|r| r.sent && &r.relay == relay && &r.wire_id == wire)
        });
        if self.detached_selectors.is_empty() {
            return;
        }
        let rejoined: BTreeSet<_> = self
            .requests
            .values()
            .filter(|r| r.live && r.owns_time(None) && !r.sent && !r.complete && !r.eose)
            .flat_map(|r| {
                let selector = want_key::key(&r.page_filter);
                self.detached_selectors
                    .iter()
                    .filter(move |((relay, _), filters)| {
                        relay == &r.relay && filters.contains(&selector)
                    })
                    .map(|(wire, _)| wire.clone())
            })
            .collect();
        // Retire the old generation before another REQ can duplicate its detached
        // selector. The remaining owners keep their own cursor/EOSE and resume normally.
        for (relay, wire) in rejoined {
            self.close_group(&relay, &wire);
        }
    }
}
