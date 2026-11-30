# Custom tabs

## Purpose

Create, read and share an experimental feed from the workspace.

## CT1 Create and read a custom feed

- New tab shows Your tabs above the usual views. Each saved tab shows its name and
  a faint summary of its people, topics and kinds. Search finds saved tabs by name.
  Make a tab opens an editor. The display name is the tab title.
- The editor starts with Name, People, Kinds, Topics, Words, Relays and Has. A
  faint Experimental label sits beside its title. People offers Everyone, People
  I follow, Me, Chosen people and A list. Chosen people accepts a name or an
  npub. A list accepts a follow set or a pasted naddr. Notes and Reposts are
  checked initially. Articles and Pictures can be selected independently.
  Topics and Relays are removable chips. Topics match any entered tag. Has
  offers Any, Image, Video and Link.
- The preview uses the normal feed, including its filter bar, note faces, live
  head, folding and time rail. It updates after a pause in editing. Advanced
  shows the feed JSON. Changes in either direction update the other. A feed
  beyond what the form can represent shows Defined in JSON.
- Save keeps the tab in this browser. The tile menu offers Edit, Duplicate and
  Delete with Undo. Delete removes the entry from this browser. Publish sends a kind 31890 event through the selected
  account. The tile menu offers Copy link once the address is available. The
  link can include relays that accepted the publication.
- Opening a kind 31890 naddr through an app link or tab search opens the feed and
  offers Save to my tabs. The reader's published feeds also appear in Your tabs
  on other devices where their account is active.
- Unsupported parts are named in a faint line above the feed. Other branches
  can still show. Invalid syntax and exceeded limits name the cause. If no
  permitted relay advertises NIP-50, the feed reports this beside the preview.

## Wire and limits

The expression follows the [Custom Feeds draft](https://github.com/nostr-protocol/nips/blob/af4329986cae9b0ef625a01c8cefd5e802ca6895/fe.md)
and [Welshman](https://github.com/coracle-social/welshman/blob/master/packages/feeds/src/core.ts).
The engine translates its branches into shared wants (Q1) and filters retained
events by the same expression. Has and the filter bar are device-local.

Expressions allow 16 KiB of JSON, eight levels, 64 nodes, 16 base wants, 600
authors in one selector and eight explicit relays in one selector. Feed
expressions may use public follow-set people and public interest tags. Custom
tag mappings, labels, DVMs, web-of-trust scores, followers and follows-of-follows
are deferred. List contents are read with the same view lifecycle as other
wants.

## Checks

- Compile each supported node, combine nested sets, report deferred features
  and reject the stated limits in native tests.
- Make a tab matching followed people and one topic. Check preview rows,
  save, reload, and open it from Your tabs or tab search.
- Publish to a local fixture relay, open the naddr in a fresh workspace and
  save it there. Capture New tab, editor and saved tab at 390 and 1440 pixels.
