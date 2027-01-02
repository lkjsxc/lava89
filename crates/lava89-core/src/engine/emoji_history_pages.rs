//! Paging the finite own-reaction read back to its 500-event bound.
use super::{Answer, Engine, owner, picks};

// Relays send at most 200 events a REQ (Post 346760): three full pages reach the 500-event bound, a relay that
// advertises a lower limit takes more, and a stalled cursor ends the read. The deadline bounds them all.
const MAX_PAGES: u8 = 6;

impl Engine {
    /// Each relay keeps its own wire cursor through Network::page_request.
    /// A locally held old reaction cannot advance any relay past a gap.
    pub(super) fn next_emoji_history_page(&mut self, account: &str, now: u64) -> bool {
        let Some(entry) = self.emoji_history.pending.get(account) else {
            return false;
        };
        if now >= entry.deadline || entry.pages >= MAX_PAGES {
            return false;
        }
        let member = owner(account);
        let mut pages = self
            .network
            .requests
            .values()
            .filter(|r| {
                r.members.contains(&member)
                    && r.page_filter.until == Some(entry.until)
                    && r.answered_page()
            })
            .peekable();
        let Some(first) = pages.peek() else {
            return false;
        };
        // Prefer full pages. A relay may silently cap its replies below the
        // advertised limit, so probe a short advancing page as well.
        let cursor = self
            .network
            .page_cursor(&first.page_filter)
            .or_else(|| pages.filter_map(|r| r.oldest).max());
        let Some(oldest) = cursor.filter(|at| *at < entry.until) else {
            return false;
        };
        let (held, floor) = picks::held(&self.store, account, entry.top);
        if held == picks::MAX_EVENTS && floor.is_some_and(|at| at >= oldest) {
            return false;
        }
        let picks = picks::aggregate(&self.store, account, now);
        let refreshed_at = self
            .emoji_history
            .cached
            .get(account)
            .map_or(0, |cached| cached.refreshed_at);
        let Some(entry) = self.emoji_history.pending.get_mut(account) else {
            return false;
        };
        // Inclusive: events sharing the oldest second can continue on the next page; the store keeps one of each.
        entry.until = oldest;
        entry.pages += 1;
        let answers = entry.waiters.iter().map(|(client, req)| Answer {
            client: *client,
            req: req.clone(),
            account: account.into(),
            picks: picks.clone(),
            refreshed_at,
            pending: true,
        });
        // The caller replans once for every page and settled read.
        self.emoji_history.answers.extend(answers);
        true
    }

    /// The current page is answered: every request serving it (by its `until`) completed or reached EOSE.
    /// A request still serving the previous page does not count, so a deferred replan cannot end a page early.
    pub(super) fn emoji_history_finished(&self, account: &str, until: u64) -> bool {
        if self.network.verifying {
            return false;
        }
        let owner = owner(account);
        let mut requests = self
            .network
            .requests
            .values()
            .filter(|request| {
                request.members.contains(&owner) && request.page_filter.until == Some(until)
            })
            .peekable();
        requests.peek().is_some() && requests.all(|request| request.complete || request.eose)
    }
}
