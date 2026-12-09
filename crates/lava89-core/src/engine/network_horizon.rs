//! Historical evidence from the actual filter sent on an answered relay request.
use super::*;
use crate::engine::even_history::Scope;
use std::ops::Range;

const BAND_SECONDS: u64 = 86_400;
const BANDS_PER_PASS: usize = 8;

impl Request {
    pub(super) fn answered_range(&self) -> Option<Range<u64>> {
        if !self.received.verified() || self.page_answered_at.is_none() {
            return None;
        }
        self.delivered_range()
    }

    /// The answered range from the relay's EOSE alone, before the verify queue
    /// drains and `page_answered_at` is set. The answered ledger records it this
    /// early: its evidence holds only while every received ID is held in the
    /// store, and only verified events are.
    pub(super) fn delivered_range(&self) -> Option<Range<u64>> {
        if !self.asked || !self.page_eose || self.sent_at == 0 || self.verification_retry {
            return None;
        }
        let high = self
            .filter
            .until
            .unwrap_or(self.created_at / 1000)
            .saturating_add(1);
        let since = self.filter.since.unwrap_or(0);
        let low = if self.received.len() >= self.page_limit {
            since.max(self.oldest?.saturating_add(1))
        } else {
            since
        };
        (low < high).then_some(low..high)
    }
}

impl Network {
    pub(in crate::engine) fn has_history_answer(&self, sub: &str) -> bool {
        let repair = format!("~repair:{sub}");
        self.requests.values().any(|r| {
            r.page_eose
                && r.page_answered_at.is_some()
                && r.sent_at != 0
                && r.owns_time(None)
                && (r.members.contains(sub) || r.members.contains(&repair))
        })
    }

    /// Held answers restored from an earlier session for this logical filter.
    fn restored_pages<'a>(&'a self, filter: &'a NostrFilter) -> impl Iterator<Item = Page<'a>> {
        self.answered.pages().filter_map(move |record| {
            let mut family = record.page.page_filter.clone();
            family.until = filter.until;
            family.since = filter.since;
            want_key::same(&family, filter).then(|| (&record.page, Some(record.range.clone())))
        })
    }

    /// Start at the existing boundary and extend only through adjoining evidence.
    /// Scratch is one interval per existing request and at most three signers per band.
    pub(in crate::engine) fn history_boundary(
        &self,
        sub: &str,
        filter: &NostrFilter,
        scope: &Scope<'_>,
        edge: u64,
    ) -> (u64, bool) {
        let repair = format!("~repair:{sub}");
        let pages: Vec<_> = self
            .requests
            .values()
            .filter(|r| {
                r.owns_time(None) && (r.members.contains(sub) || r.members.contains(&repair))
            })
            .filter(|r| {
                let mut family = r.page_filter.clone();
                family.until = filter.until;
                want_key::same(&family, filter)
            })
            .map(|r| (r, r.answered_range()))
            .chain(self.restored_pages(filter))
            .collect();
        extend(&pages, scope, edge, filter.since.unwrap_or(0))
    }
}

type Page<'a> = (&'a Request, Option<Range<u64>>);

/// An empty interval requires a verified answer from every retained route for
/// the full selector. A newer head can coexist with a deeper page on a route.
fn gap(pages: &[Page<'_>], edge: u64) -> Option<(u64, Option<u64>)> {
    let mut routes = BTreeMap::new();
    for (page, span) in pages {
        let floor = routes.entry(&page.relay).or_insert(edge);
        if page.shard.is_none()
            && let Some(span) = span
            && span.start < edge
            && edge <= span.end
        {
            *floor = (*floor).min(span.start);
        }
    }
    let floor = routes.into_values().max().filter(|&floor| floor < edge)?;
    let newest = pages
        .iter()
        .flat_map(|(page, _)| {
            page.received
                .iter()
                .filter_map(|id| page.received.timestamp(id))
        })
        .filter(|&at| (floor..edge).contains(&at))
        .max();
    Some((floor, newest))
}

fn extend(pages: &[Page<'_>], scope: &Scope<'_>, mut edge: u64, since: u64) -> (u64, bool) {
    let mut admitted = edge;
    for _ in 0..BANDS_PER_PASS {
        let adjoining = pages
            .iter()
            .filter_map(|(page, span)| Some((page, span.as_ref()?)))
            .filter(|(_, span)| span.start < edge && edge <= span.end);
        let Some(floor) = adjoining.clone().map(|(_, span)| span.start).min() else {
            break;
        };
        if scope.required == 0 {
            return (floor, floor == since);
        }
        let floor = floor.max(edge.saturating_sub(BAND_SECONDS));
        let mut authors = BTreeSet::new();
        let mut oldest = edge;
        for (page, span) in adjoining {
            for id in page.received.iter() {
                let Some(at) = page.received.timestamp(id) else {
                    continue;
                };
                if at < floor.max(span.start) || at >= edge {
                    continue;
                }
                if let Some(author) = scope.contributor(id) {
                    if authors.len() < scope.required {
                        authors.insert(author);
                    }
                    oldest = oldest.min(at);
                }
            }
        }
        if authors.len() < scope.required {
            if !scope.skip_empty_home_gap {
                break;
            }
            match gap(pages, edge) {
                // Leave the admitted edge where it was if the checked empty
                // space ends without another qualifying extension.
                Some((_, Some(at))) if at < floor => edge = at + 1,
                Some((floor, None)) if floor == since => return (admitted, true),
                Some((floor, None)) => edge = floor,
                _ => break,
            }
        } else {
            edge = oldest;
            admitted = oldest;
        }
    }
    (admitted, admitted == since)
}
