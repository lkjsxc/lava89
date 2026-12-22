# Preview service

## Purpose

Optional same-origin metadata for linked public pages, isolated from accounts.

## Table of Contents

- mod.rs: HTTP routes, origin policy, concurrency and client rate limits.
- security.rs: target validation, public-address checks and pinned resolution.
- fetch.rs: bounded HTTP, manual redirects and oEmbed discovery.
- metadata.rs: Open Graph, Twitter, oEmbed and Japanese charset decoding.
- cache.rs: bounded persistent answers and negative cache.
- fetch_test.rs: redirect, shared-budget and fake-site HTTP regressions.
- tests.rs: loopback fake pages, refusal, metadata, cache and HTTP checks.
- youtube.rs, video_page.rs: YouTube, niconico and Vimeo videos as a poster, title and channel.
- bluesky.rs: a public Bluesky post, its pictures and one quote, from the open AppView.
- x_source.rs, x_post.rs and x_text.rs cover X syndication and text entities.
- x_oembed.rs extracts sanitized fallback text from X oEmbed.
- x_media.rs: same-origin delivery of bounded X CDN still images.

## Release

The [release train](../../../../docs/engine-shipping.md) ships only the static app. This binary is installed by a
separate host step (docs/hosting-needs.md#optional-preview-route), so a change here is live only after that step.
Until then the app draws a plain link for a provider the running host does not know.

## X posts

Status URLs on x.com and twitter.com share one host cache entry per id.
The host tries X's public widget JSON for 3.5 seconds, then official oEmbed
within the same six-second, 512 KiB metadata budget. Each host process makes
at most 30 new widget JSON lookups per minute and uses oEmbed above that rate.
A provider tombstone
ends the lookup. A tombstone with an explicit restriction becomes
`restricted`. An ambiguous one becomes `unavailable`. Unsupported or
missing details yield a partial post or the original link. Metadata responses
fit the Worker's 32 KiB cap. Rich and partial posts have a 15-minute cache
lifetime. Unavailable and restricted responses have five minutes.

The widget JSON is undocumented and can change or become inaccessible.
[X's published embed instructions](https://docs.x.com/x-for-websites/embedded-posts/overview)
describe the widget and its display requirements. A custom card and local
cache need review against [X's developer policy](https://docs.x.com/developer-terms/policy).
The route uses public, unauthenticated requests. It sends neither embed markup
nor third-party script to the client. Video media carry a still poster.
Image requests allow four active transfers and 20 requests total, including
queued requests. They have an independent 120/minute per-client limit and a
six-second deadline covering the queue and transfer. Only X CDN raster paths and matching raster
signatures are accepted. The browser's persisted public row snapshot omits
structured external posts, which the Worker refreshes as the reader nears them.
