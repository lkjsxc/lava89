# Kind-0 profile address quotes

## Purpose

Resolve quoted profile addresses to verified kind-0 metadata in the Worker.

## Contract

- `ReferenceKind` adds `profile` for a kind-0 `naddr` with an empty identifier or a corresponding `q` coordinate.
- `AddressQuote.coordinate` supplies the stable lookup and snapshot identity `0:<pubkey>:` for a profile.
- `AddressQuote.handle` supplies the account's metadata name alongside the usual display name in `Quote.author`.
- `Draft.quote` accepts a kind-0 `naddr` as well as the existing event ID.
- `link.check` with route `a` identifies a kind-0 coordinate as a Profile target. The Profile query accepts its `naddr` and relay hints.

The author's existing fields carry the pubkey, npub, display name, avatar and NIP-05. The existing
`AddressQuote.summary` carries up to 160 characters of the bio. A muted quote carries its coordinate
and visibility reason. A body that is not a JSON object contributes no profile fields.

A `q` tag matching an inline pointer contributes relay hints to the same coordinate, with at most
32 missing addresses and eight hints per address per view. A finite kind-0 request tracks one
author with limit 1 and no `#d` constraint. The request preserves the coordinate's result through
relay completion even when ordinary profile hydration batches several authors. Requests end when
the view no longer needs the target.
An admitted kind-0 revision refreshes already delivered cards, including when the containing
note has no native row change. The resident index and metadata checkpoint prefer valid metadata,
then the NIP-01 timestamp and lowest-ID tie break. A malformed-only revision can supply the
profile editor's repair timestamp while the card seeks valid metadata.

The unpublished compose payload adds one coordinate `q` tag per quoted profile, with a normalized
hint when available. Typing or pasting the pointer and preparing an explicit profile quote use
the same path.
