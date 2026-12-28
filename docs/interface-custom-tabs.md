# Custom tabs

## Purpose

Read kind 31890 feeds from shared Nostr addresses and tabs already open in the workspace.

## CT1 Read a linked custom feed

- New tab lists the usual views and Napplets. A kind 31890 naddr or an
  `/open/` link opens a read-only feed tab. The launcher and command field
  accept the link. A napplet can open it through `napplet:feed/open`.
- The tab uses the standard feed, including the filter bar, live head and
  time rail. Its tile menu offers Copy link when the feed has an address.
- Feed tabs already open keep their definition, filters and reading position.
  The saved feed library stays in device storage. New tab and the command field
  list only currently available views, napplets and open tabs as applicable.
- Unsupported parts are named in a faint line above the feed. Other branches
  can still show. Invalid syntax and exceeded limits name the cause. A feed
  using search reports when no permitted relay advertises NIP-50.

## Wire and limits

The expression follows the [Custom Feeds draft](https://github.com/nostr-protocol/nips/blob/af4329986cae9b0ef625a01c8cefd5e802ca6895/fe.md)
and [Welshman](https://github.com/coracle-social/welshman/blob/master/packages/feeds/src/core.ts).
The engine translates its branches into shared wants (Q1) and filters retained
events by the same expression. Has and the filter bar are device-local.

Expressions allow 16 KiB of JSON, eight levels, 64 nodes, 16 base wants, 600
authors in one selector and the planner's 20 distinct explicit relays per feed. Feed
expressions may use public follow-set people and public interest tags. Custom
tag mappings, labels, DVMs, web-of-trust scores, followers and follows-of-follows
are deferred. List contents are read with the same view lifecycle as other
wants.

## Checks

- Compile each supported node, combine nested sets, report deferred features
  and reject the stated limits in native tests.
- Open a kind 31890 address from a fixture relay. Check normal rows and Copy
  link. Reopen a saved workspace and confirm its existing feed still reads.
- Check New tab at 390 and 1440 pixels in English and Japanese with an
  existing saved feed in device storage.
