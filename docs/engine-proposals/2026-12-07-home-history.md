# Home history feedback

## Purpose

Let Home report when a history demand has stalled and retry its active pages.

- Protocol 31 adds optional `Timeline.olderStalled`, set when Home's current pages cannot extend the admitted history.
- Protocol 31 adds `{ t: 'retryHistory', sub }`, which wakes a timed-out active Home history page for a visible subscription.
