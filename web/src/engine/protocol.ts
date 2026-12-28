// The one contract between the interface (main thread, TypeScript) and the engine (a Worker: Rust/WASM, or the
// mock in `engine/mock/`). Messages are plain structured-clone values. The frontend owns this file; the engine
// mirrors it with serde (`t`, `k`, `a`, `op` and `kind` are the tags; field names are camelCase) and proposes
// changes in an entry under docs/engine-proposals/.
//
// Division of work: the engine owns relay connections, request planning, the event store, signature checks,
// parsing, heuristics, ranking, publishing, uploads, keys and avatar derivation/cache policy. The interface owns
// drawing and live face leases; it never parses an event or opens a socket. Rows arrive as finished view models.
//
// Transport: `worker.postMessage(ToEngine)` and `worker.onmessage = (FromEngine)`. The engine posts `ready` once
// after it has loaded; the interface sends `configure` and `hint` first and may send anything else before `ready`
// (the engine queues it). Unknown tags are ignored by both sides, so either side can be ahead by one version.

export type {
  ActivityOutput,
  ActivityQuery,
  FollowingActivityRow,
  ReactorRow,
  ReposterRow,
} from './activity-types.ts';
/** 2: `account.key` exists. An engine that reports 1 cannot hand a key back, so the interface does not offer to
 * create an account on it.
 * 3: the query fields `phrases`, `exclude`, `has`, `from`, `notifications` and `show`. The interface draws their
 * controls only for an engine that reports 3 or more, and sends an older one the plain words in `text`.
 * 5: optional link previews, engine configuration and the near-note hint.
 * 4: channels (NIP-28): the sources `channels` and `channel`, `ChannelRow`, `NoteRow.channel`, `Draft.channel` and
 * the actions `channel.join`, `channel.save`, `channel.seen`. The interface draws no channel control for an engine
 * that reports less. */
/** 5: `their-home` uses `pubkey`/`ref` as the follow-list owner, independent of the acting account.
 * `people` returns at most six prefix matches from the device, follows first, then participants of `id`'s
 * thread. `authors` instead requests those profiles (at most 32); `ref` explicitly resolves a person.
 * Author.profileId identifies kind 0 for image retry. Draft.mentions holds selected UTF-16 text ranges;
 * the engine validates their labels, expands them to nostr:npub and derives p tags.
 * Also adds cache-wide month counts, window ordinals and month/ordinal anchors for time rails. */
/** 6: private messages, external encryption, encrypted key import/export and session locks. */
/** 7: atomic private visibility, correlated upload cancellation and signer ownership. */
/** 8: private conversation identities, display models, inbox lists and private draft storage. */
/** 9: provider-authorized zaps, unpaid invoice intents and current reading hints. */
/** 10: account-scoped private lists with owned signer cancellation. */
/** 11: owner-bound ephemeral bunker authorization challenges. */
/** 12: finite storage inspection; no storage mutation. */
/** 13: engine-authorized public rendering snapshots, independent of the protected event store. */
/** 14: bounded act chains, profile act context and unresolved notification states. */
/** 15: bounded absolute cache windows and current follow-list provenance. */
/** 18: public NIP-51 pins, merge-safe own-note pin actions, and per-row pin state. */
/** 20: device push enrollment, withdrawal and delivery tests. */
/** 21: bounded own-reaction emoji history and merge-safe public custom emoji editing. */
/** 32: the `zaps` source: a live flow of provider-authorized zap receipts as `ZapFlowRow`s. */
/** 33: revocable cache-only Trending samples. */
/** 35: the `calendar` source, `calendarEvent` rows and the `rsvp` publication (calendar-types.ts). The release
 * train may renumber this step so that it follows every earlier one; CALENDAR_SINCE follows this constant. */
/** 35: NIP-53 live activities: the `live` and `stream` sources, `LiveRow`, `LiveChatRow` and `Draft.live`. */
export type { LiveChatRow, LiveRow } from './live-types.ts';
export type * from './trending-types.ts';

import type { ActionWindowInput, ActionWindowUpdate } from './action-window-types.ts';
import type { CheckQuery, CheckState } from './check-types.ts';

export type * from './check-types.ts';

import type { ActivityOutput, ActivityQuery, FollowingActivityRow } from './activity-types.ts';
import type { CalendarRow, CalendarRsvpPublish } from './calendar-types.ts';
import type { FollowCareInput, FollowCareState } from './follow-care-types.ts';
import type { FollowManyAction, FollowPackRow } from './follow-pack-types.ts';
import type { LiveChatRow, LiveRow } from './live-types.ts';
import type { TrendingOutput, TrendingQuery } from './trending-types.ts';
import type { WalletCommand, WalletState } from './wallet-types.ts';

export type * from './follow-care-types.ts';

/** 33 adds finite owner-only follow list recovery observations; 34 adds cache-only Trending reads;
 * 35 adds the calendar source and RSVPs; 36 adds NIP-53 live activities; 37 the `badges` source.
 * 38 adds `follow-packs` and `follow.many` (follow-pack-types.ts).
 * 39 asks more relays in follow list recovery and lets `follow.many` name people without a pack.
 * 40 adds `Account.followDrop` and `follow-drop.told`.
 * 41 adds `Query.terms` and `SubState.searchPeople`. */
export const PROTOCOL_VERSION = 41;
/** The `emoji` source's row bound (docs/emoji-sets.md): a snapshot this long may be cut, so the picker says so. */
export const EMOJI_ROWS = 4096;
/** The distinct sets the `emoji` source reads from the owner's list, in its order; `SubState.limited` says it names more. */
export const EMOJI_SETS = 32;
export type EmojiUsage = {
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
  readonly source?: string;
  readonly set?: string;
  readonly n: number;
  readonly at: number;
};
export type EmojiHistoryOutput = {
  readonly t: 'emoji.history';
  readonly req: ReqId;
  readonly account: Pubkey;
  readonly picks: readonly EmojiUsage[];
  readonly refreshedAt: number;
  readonly pending: boolean;
};
export type EmojiSetRow = {
  readonly kind: 'emojiSet';
  readonly key: string;
  readonly address: string;
  readonly title: string;
  readonly author: Author;
  readonly count: number;
  readonly preview: readonly Emoji[];
  readonly available: boolean;
};
/** A verified public kind-30030 record from the emoji-sets subscription. */
export type EmojiDiscoveryRow = EmojiSetRow & {
  readonly note?: NoteRow;
  readonly identifier: string;
  readonly image?: string | null;
  readonly description?: string | null;
  readonly naddr: string | null;
  readonly createdAt: Millis;
  readonly saved: boolean;
  readonly membershipKnown: boolean;
  readonly emojis: readonly Pick<Emoji, 'code' | 'url'>[];
  readonly limited: boolean;
  readonly relays: readonly string[];
};
export type EmojiSetScope =
  | { readonly type: 'recent' | 'following' | 'usedByFollowing' | 'mine' }
  | { readonly type: 'author'; readonly pubkey: Pubkey };
export type EmojiSetDraft = {
  readonly identifier?: string;
  readonly title: string;
  readonly image?: string;
  readonly description?: string;
  readonly emojis: readonly Pick<Emoji, 'code' | 'url'>[];
};
export type EmojiSetMutation = {
  readonly a: 'emoji.set';
  readonly as: Pubkey;
  readonly change:
    | { readonly type: 'save'; readonly draft: EmojiSetDraft }
    | { readonly type: 'delete'; readonly reference: string };
};
export type EmojiChange =
  | {
      readonly type: 'emoji';
      readonly code: string;
      readonly url: string;
      readonly address?: string;
    }
  | { readonly type: 'set'; readonly reference: string };
export type EmojiEdit = {
  readonly a: 'emoji.edit';
  readonly as: Pubkey;
  readonly change: EmojiChange;
  readonly on: boolean;
};

/** Chosen by the interface, unique among its open subscriptions. */
export type SubId = string;
/** Chosen by the sender of a request, unique among its pending requests. */
export type ReqId = string;
/** 64 lower-case hex characters. */
export type Pubkey = string;
/** Identity of a row inside one subscription: stable for as long as the subscription lives, and the same for the
 * same thing across subscriptions and reloads wherever that is possible (an event id, a pubkey, a relay URL).
 * Opaque to the interface, which only compares keys and hands them back as anchors. */
export type RowKey = string;
/** Milliseconds since the epoch. The interface formats every time itself (language, absolute or relative). */
export type Millis = number;

// ───────────────────────────────────────── queries ─────────────────────────────────────────

export type Source =
  | 'activity' // client-side adapter over finite grouped activity pages
  | 'their-home' // notes of the people `pubkey`/`ref` follows, usable signed out
  | 'people' // local mention suggestions or explicit profile requests (since 5)
  | 'home' // notes of the people the account follows
  | 'custom-feeds' // signed-in account's kind 31890 feed catalog, or one feed by id/ref
  | 'custom' // the Custom Feeds expression in customFeed
  | 'global' // notes from the account's read relays
  | 'profile' // one `ProfileRow` first, then that person's notes (so the header scrolls away with them)
  | 'thread' // ancestors, the focused note, replies; `NoteRow.thread` says which is which
  | 'notifications'
  | 'search' // `text` is the search; note rows, with matching people first as person rows
  | 'hashtag'
  | 'bookmarks'
  | 'pins' // public kind-10001 e tags for pubkey/ref, in list order; separate from chronology
  | 'list' // a NIP-51 people list or set, by `id`
  | 'relay' // one `RelayRow` first (key `relay:<url>`), then the notes that relay itself served, by `relay`
  | 'followers' // person rows
  | 'following' // person rows
  | 'mutes' // mute rows: people, words, hashtags and threads the account muted
  | 'relays' // relay rows: every relay the engine knows, those in use first
  | 'media-servers' // server rows: where uploads go
  | 'emoji-sets' // bounded public emoji-set discovery; ref or id selects one coordinate
  | 'emoji-list' // direct emoji and referenced set summaries in the selected account's list order
  | 'emoji' // emoji rows: the account's custom emoji (NIP-30), for the picker
  | 'emoji-prefetch' // the picker projection with low-priority, bounded set reads
  | 'diagnostics' // info rows about the engine itself
  // Since version 4 (NIP-28 public chat).
  | 'channels' // channel rows: the channels on the reader's list first (in the list's order), then the others known
  | 'channel' // one `ChannelRow` first, then the channel's messages as note rows, newest first
  // Since version 32.
  | 'zaps' // zap flow rows, newest first; `show` picks the scope: 'global' (default), 'following', 'me'
  // Since version 35. NIP-52 calendar events in start order; `show: 'following'`, `since` (the reader's day start), `ref` picks one.
  | 'calendar'
  // Since version 36 (NIP-53).
  | 'live' // `LiveRow`s from the read relays: live, planned, quiet, then ended
  | 'stream' // `id`: a 30311 coordinate. One `LiveRow` first (once known), then `LiveChatRow`s, newest first
  // Since version 37. Read-only NIP-58; docs/badges.md.
  | 'badges' // `pubkey`/`ref` (a person) or `tag`/`ref` (a 30009 address or naddr); else `show` 'mine' | 'following'
  // Since version 38.
  | 'follow-packs'; // follow pack rows, newest first; `show: 'following'` keeps packs by follows; `tag` picks one

export type NotificationType = 'mention' | 'reply' | 'repost' | 'reaction' | 'zap';

/** What a subscription shows. Fields that do not apply to a source are ignored. */
export type CustomFeed = [string, ...unknown[]];

export type Query = {
  readonly applet?: {
    readonly filter?: Readonly<Record<string, unknown>>;
    readonly filters?: readonly Readonly<Record<string, unknown>>[];
    readonly relays?: readonly string[];
    readonly events?: boolean;
    readonly manifests?: boolean;
    readonly finite?: boolean;
  };
  readonly customFeed?: CustomFeed;
  /** Opt in to account-scoped external private-list reads; separate from DM consent. */
  readonly privateLists?: boolean;
  readonly source: Source;
  /** Public emoji catalog scope; omitted preserves recent discovery. */
  readonly scope?: EmojiSetScope;
  /** The acting account (whose follows, mutes and own state apply). Absent: reading signed out. */
  readonly account?: Pubkey;
  /** `profile`, `followers`, `following`: whose. */
  readonly pubkey?: Pubkey;
  /** `thread`: the focused note (event id, hex). `channel`: the channel (id of its creation event, kind 40). */
  readonly id?: string;
  /** In place of `pubkey` or `id`: a reference as a person typed it or as an address carried it (npub, nprofile,
   * note, nevent, naddr, or a NIP-05 name). The engine resolves it; the interface never decodes one. */
  readonly ref?: string;
  /** `hashtag`: without `#`. `list`: the list's address. */
  readonly tag?: string;
  /** `relay`: the relay's address (ws or wss); the engine normalizes it and refuses anything else. */
  readonly relay?: string;
  // Filters. They narrow any note source and are part of the query: changing one means `close` and `open`.
  /** Only notes by these people. */
  readonly authors?: readonly Pubkey[];
  readonly since?: Millis;
  readonly until?: Millis;
  /** `notifications`: only these types (absent: all). */
  readonly types?: readonly NotificationType[];
  /** `only`: notes with media; `none`: notes without. */
  readonly media?: 'only' | 'none';
  /** Replies among the notes (default true for `profile`, `home`; the engine decides elsewhere). */
  readonly replies?: boolean;
  /** Legacy Profile Posts queries may exclude reposts; the profile UI always includes them. */
  readonly reposts?: boolean;
  /** BCP 47 primary tags; only notes the engine judges to be in one of them. */
  readonly language?: readonly string[];
  /** Words every note must contain (any case). For `search` this is the search itself. For `channels`: words the
   * channel's name or about text must contain; a reference to a channel (its nevent, note or 64 hex id) gives
   * that channel alone, fetched when it is not known yet. */
  readonly text?: string;
  /** Since 41. Values are alternatives. Time bounds are inclusive decimal milliseconds. */
  readonly terms?: readonly {
    readonly key: 'text' | 'from' | 'to' | 'tag' | 'is' | 'has' | 'lang' | 'since' | 'until';
    readonly values: readonly string[];
    readonly not: boolean;
  }[];
  // Since version 3.
  /** Exact phrases every note must contain (any case), spaces included. */
  readonly phrases?: readonly string[];
  /** Words or phrases: a note that contains any of them (any case) is left out. */
  readonly exclude?: readonly string[];
  /** Only notes that carry every one of these: a picture, a video, a link in the text. */
  readonly has?: readonly ('image' | 'video' | 'link')[];
  /** Only notes by these people, each as the reader typed it: an npub or nprofile, a NIP-05 name, or a display
   * name. The engine resolves them (a display name against the profiles it knows, exact match first); one that
   * resolves to nobody matches nothing. With `authors`, the union of both. */
  readonly from?: readonly string[];
  /** `home`, `global`: the account's notifications flow into the list at their own time, as `NotificationRow`s
   * (the same rows the `notifications` source gives; one whose note is already in the list is left out). */
  readonly notifications?: boolean;
  /** `profile`: which of the person's events follow the header. `posts` (also the default): their notes that
   * answer nobody and their reposts; `replies`: their replies; `reposts`: the notes they reposted (as repost
   * rows); `reactions`: the notes they reacted to, newest reaction first; `media`: notes with a picture or video.
   * `home` + `articles`: published articles authored by the reader's follows (excluding the reader), newest revision first. */
  readonly show?:
    | 'posts'
    | 'replies'
    | 'reposts'
    | 'reactions'
    | 'media'
    | 'articles'
    | 'lists'
    | 'all'
    | 'relays'
    | 'zaps'
    | 'zaps-sent'
    | 'napplets'
    // `zaps` scopes: to or from the people the account follows, or the account itself.
    | 'global'
    | 'following'
    | 'me'
    // `badges`: the account's own badges.
    | 'mine';
};

/** Where a window sits. `top` follows the head of the list: new rows are inserted as they arrive. A key holds
 * the list still around that row: rows that arrive above are only counted (`fresh`). */
export type Anchor =
  | 'top'
  | { readonly key: RowKey }
  | { readonly at: Millis }
  | { readonly month: Millis; readonly offset: number; readonly returnKey?: RowKey };

// ───────────────────────────────────────── view models ─────────────────────────────────────────

export type Emoji = {
  readonly code: string;
  readonly url: string;
  readonly address?: string;
  /** Title of the exact tagged set already known to this device. */
  readonly set?: string;
};

export type Author = {
  readonly pubkey: Pubkey;
  readonly profileId?: string;
  readonly npub: string;
  /** Display name. May contain `:code:` of `emoji`. Until the profile is known it is empty, the pubkey or the npub:
   * the interface then shows a short npub form in its place. */
  readonly name: string;
  /** Present only for the acting account’s public follow-list petname. */
  readonly profileName?: string;
  readonly emoji?: readonly Emoji[];
  /** https or data URL, or absent: the interface draws a flat circle in a colour from the pubkey. */
  readonly picture?: string;
  /** NIP-05 name as typed in the profile ("name@example.com"; "_@" already dropped). */
  readonly nip05?: string;
  /** The NIP-05 name was checked and points to this pubkey. */
  readonly verified?: boolean;
  /** The reader muted this person (rows by them are normally not sent at all). */
  readonly muted?: boolean;
  readonly bot?: boolean;
  /** The reader follows this person. Absent: not known (the interface then names the most recent actor). */
  readonly followed?: boolean;
};

/** Note text, already split. Media addresses are taken out of the text and listed in `NoteRow.media`. */
export type Segment =
  /** `mark` (articles only, additive): 1 emphasis, 2 strong, 3 both; `code` inline code; `strike` struck through. */
  | {
      readonly k: 'text';
      readonly text: string; // may contain "\n"
      readonly mark?: 1 | 2 | 3;
      readonly code?: true;
      readonly strike?: true;
    }
  | { readonly k: 'link'; readonly url: string; readonly text: string } // Original URL and its display label
  | { readonly k: 'mention'; readonly pubkey: Pubkey; readonly name: string }
  | { readonly k: 'hashtag'; readonly tag: string }
  | ({ readonly k: 'emoji' } & Emoji)
  /** Inline NIP-19 from a bare token, nostr: URI or web link. The full URI is the tooltip.
   * `text` holds a resolved title, an authored link label or the compatibility display text.
   * `fallback` selects the local kind name and includes a profile name when known. */
  | ReferenceSegment;

export type ReferenceKind =
  | 'note'
  | 'profile'
  | 'article'
  | 'custom-feed'
  | 'napplet'
  | 'emoji-set'
  | 'live'
  | 'community'
  | 'list'
  | 'calendar'
  | 'item';

export type ReferenceSegment = {
  readonly k: 'ref';
  readonly bech32: string;
  readonly text: string;
  readonly fallback?: { readonly kind: ReferenceKind; readonly author?: string };
  /** Written without `nostr:`: `text` is the author's own string, drawn whole as a link and never as a card. */
  readonly written?: true;
  /** The referenced post or address as a card, when its note or address is known (docs/design.md, Embedded posts). */
  readonly quote?: Quote;
};

/** NIP-23 Markdown, parsed by the engine into blocks (docs/articles.md). Inline parts are note segments: a link's
 * `text` is its label; `ref` is a nostr: note, nevent or naddr; no raw HTML ever reaches the interface. */
export type ArticleBlock = { readonly line?: number } & (
  | {
      readonly k: 'heading';
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly inline: readonly Segment[];
    }
  | { readonly k: 'paragraph'; readonly inline: readonly Segment[] }
  | { readonly k: 'quote'; readonly blocks: readonly ArticleBlock[] }
  | {
      readonly k: 'list';
      readonly ordered: boolean;
      /** First number of an ordered list, when not 1. */
      readonly start?: number;
      /** Task lists: per item, true checked, false open, absent a plain item. */
      readonly checks?: readonly (boolean | null)[];
      readonly items: readonly (readonly ArticleBlock[])[];
    }
  | { readonly k: 'code'; readonly lang?: string; readonly text: string }
  /** An image or a video standing on its own line: https or http only. */
  | { readonly k: 'media'; readonly media: Media }
  | { readonly k: 'rule' }
  | {
      readonly k: 'table';
      readonly align: readonly ('left' | 'center' | 'right' | null)[];
      readonly head: readonly (readonly Segment[])[];
      readonly rows: readonly (readonly (readonly Segment[])[])[];
    }
);

/** A kind 30023 article (or the reader's own 30024 draft) on a `NoteRow`. Its `segments` are then empty. */
export type Article = {
  /** The `d` tag. */
  readonly identifier: string;
  /** naddr of the address (author, kind, identifier) with relay hints: copies and opens the newest version. */
  readonly address: string;
  /** '' when the event has no title. */
  readonly title: string;
  readonly summary?: string;
  /** Cover picture, https or http. */
  readonly image?: string;
  /** `published_at`: the first publication. The row's `at` is this version's time. */
  readonly publishedAt?: Millis;
  /** `t` tags, at most 12. */
  readonly topics: readonly string[];
  /** Visible non-whitespace Unicode characters in the body. */
  readonly chars: number;
  readonly blocks: readonly ArticleBlock[];
  /** The Markdown as written, only on the reader's own article (for Edit). */
  readonly source?: string;
  /** Only on the reader's own article: a relay has served this version, so it is known to be published. */
  readonly relayed?: boolean;
  /** Kind 30024: a draft on relays, never shown to anyone but its author by lava89. */
  readonly draft?: boolean;
};

export type MediaDeleteProtocol = 'blossom' | 'nip96';
export type MediaDeleteCapability =
  | 'writable'
  | 'signed-out'
  | 'read-only'
  | 'locked'
  | 'loading'
  | 'failed';
export type MediaDeleteResult = {
  readonly ok: boolean;
  readonly status:
    | 'deleted'
    | 'not-found'
    | 'unauthorized'
    | 'unsupported'
    | 'rate-limited'
    | 'signer-rejected'
    | 'signed-out'
    | 'read-only'
    | 'locked'
    | 'loading'
    | 'failed';
  readonly host: string | null;
  readonly protocol: MediaDeleteProtocol | null;
  readonly sha256: string | null;
  readonly httpStatus?: number;
  readonly reason?: string;
};

export type Media = {
  readonly type: 'image' | 'video' | 'audio';
  readonly url: string;
  /** Verified hash from signed imeta or canonical blob path; null blocks legacy URL inference. */
  readonly sha256?: string | null;
  /** Smaller rendition for feeds, when a media server offers one. For a video: its poster frame. */
  readonly thumb?: string;
  /** Pixel size when known (imeta, dim): the interface reserves the space before the file loads. */
  readonly w?: number;
  readonly h?: number;
  readonly alt?: string;
  /** Average colour "#rrggbb" for the reserved box, when known. */
  readonly color?: string;
  readonly sensitive?: boolean;
};

/** An address pointer follows the same placement and fold as an event quote. A missing target
 * keeps its pointer, kind and author while the finite relay lookup settles. */
export type AddressQuote = {
  readonly bech32: string;
  readonly kind: ReferenceKind;
  /** Stable address identity for a kind-0 profile, including when NIP-19 hints differ. */
  readonly coordinate?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly image?: string;
  /** Kind-0 account name, when it differs from or accompanies the display name. */
  readonly handle?: string;
};

export type Quote = {
  readonly address?: AddressQuote;
  /** Written in the text: the index in the row's segments before which the card stands (a q tag alone has none). */
  readonly place?: number;
} & (
  | {
      readonly state: 'ok';
      /** The event kind, absent for notes and channel messages. */
      readonly eventKind?: number;
      readonly id: string;
      readonly author: Author;
      readonly at: Millis;
      readonly segments: readonly Segment[];
      readonly media: readonly Media[];
      readonly cw?: string;
      readonly previews?: readonly LinkPreview[];
      /** First quoted event of this quote, as a reference with no nested body. */
      readonly nextId?: string;
      readonly nextRef?: ReferenceSegment;
    }
  /** Not found (yet), deleted, expired (NIP-40), or by a muted person: one quiet line, never the raw reference. */
  | {
      readonly state: 'missing' | 'loading' | 'muted' | 'deleted' | 'expired' | 'error';
      readonly id: string;
      readonly author?: Author; // address pointers identify their author even before the event arrives
      /** Scoped visibility reason for a muted quote, including the viewed Home owner's public mutes. */
      readonly reason?: string;
    }
);

export type Reaction = {
  /** A Unicode emoji, or `:code:` with `url`. */
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
  readonly set?: string;
  readonly count: number;
  readonly mine: boolean;
};

export type Counts = {
  /** Since version 13: persisted verified contributor context; hashes are never ordered. */
  readonly context?: {
    readonly lineage: string;
    /** Canonical unsigned decimal; compare with BigInt, never Number. */
    readonly generation: string;
    readonly token: string;
    /** The committed contributor/fence basis was applied to the Store. */
    readonly restored: boolean;
    /** The displayed values exactly match this committed basis. */
    readonly current: boolean;
    /** Committed public mute policy for the account; absence never clears a known policy. */
    readonly selection?: {
      readonly account: string;
      readonly id?: string;
      readonly createdAt?: string;
      readonly token: string;
      readonly committed: boolean;
    };
  };
  readonly replies: number;
  readonly reposts: number;
  readonly reactions: number;
  /** Sum of provider-authorized receipt amounts in sats, rounded down after summing. */
  readonly zaps: number;
  /** Trust completeness is separate from observed relay-page truncation. */
  readonly zapState?: ZapPhase;
  readonly zapUnverified?: number;
  readonly zapAmountMsat?: string;
  /** Fractional sats were rounded down or the numeric value was capped. */
  readonly zapLimited?: boolean;
  /** A relay request reached its limit: the numbers are lower bounds, drawn as "12+". */
  readonly partial: boolean;
};

export type ExternalPostProvider = 'x' | 'bluesky' | 'mastodon' | 'youtube' | 'niconico' | 'vimeo';

export type ExternalPostText =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'link' | 'mention' | 'hashtag';
      readonly text: string;
      readonly url: string;
    };

export type ExternalPostContent = {
  readonly url: string;
  readonly author?: {
    readonly name?: string;
    /** Provider handle without a leading @. */
    readonly handle?: string;
    readonly url?: string;
    /** Same-origin preview media URL. */
    readonly avatarUrl?: string;
  };
  readonly text: readonly ExternalPostText[];
  readonly media: readonly {
    readonly kind: 'image' | 'video';
    /** Same-origin still image URL, including the poster for video. */
    readonly url: string;
    readonly width?: number;
    readonly height?: number;
    readonly alt?: string;
  }[];
  /** Unix time in seconds. */
  readonly createdAt?: number;
};

export type ExternalPost = {
  readonly provider: ExternalPostProvider;
  readonly url: string;
} & (
  | {
      readonly state: 'ready' | 'partial';
      readonly content: ExternalPostContent;
      readonly quote?: ExternalPostContent;
      readonly replyToUrl?: string;
    }
  | { readonly state: 'loading' | 'unavailable' | 'restricted' }
);

/** Since version 5. Absent previews means the service is unavailable. At most two, in link order. */
export type LinkPreview = {
  readonly source: string;
  readonly url: string;
  readonly siteName?: string;
  readonly title?: string;
  readonly description?: string;
  readonly imageUrl?: string | null;
  readonly kind: 'loading' | 'link' | 'page' | 'post';
  readonly post?: ExternalPost;
};
/** Since version 14. One verified reaction, repost or (2026-12-27) confirmed zap; its counts remain on that act. */
export type ActRef = {
  readonly id: string;
  /** Verified action time; absent on older cached projections. */
  readonly at?: Millis;
  readonly eventKind: 6 | 7 | 16 | 9735;
  readonly counts: { readonly reposts: number; readonly reactions: number };
  readonly reactions: readonly Reaction[];
  readonly mine: { readonly reposted: boolean; readonly own: boolean };
  readonly type: 'reaction' | 'repost' | 'zap';
  /** A zap's actor is its zapper, not the wallet server that signed the receipt. */
  readonly actor: Author;
  /** `zap`: the invoice amount and the zapper's public words, at most 500 characters. */
  readonly amountMsat?: string;
  readonly comment?: string;
  /** `zap` of a profile: who received it. A zapped event is in the row's `eventContext`. */
  readonly recipient?: Author;
  readonly emoji?: {
    readonly emoji: string;
    readonly url?: string;
    readonly address?: string;
    readonly set?: string;
  };
};
export type GenericRef =
  | { readonly type: 'event'; readonly id: string; readonly kind?: number }
  | { readonly type: 'address'; readonly kind: number; readonly author: string; readonly d: string }
  | { readonly type: 'person'; readonly pubkey: string }
  | { readonly type: 'topic'; readonly tag: string }
  | { readonly type: 'link' | 'relay'; readonly url: string };
export type GenericTagLine = {
  readonly name: string;
  readonly text: string;
  readonly meaning?:
    | 'event'
    | 'person'
    | 'topic'
    | 'link'
    | 'relay'
    | 'id'
    | 'title'
    | 'image'
    | 'summary';
  readonly ref?: GenericRef;
};
export type GenericFace = {
  readonly type: 'generic';
  readonly alt?: string;
  readonly form: 'text' | 'data' | 'empty';
  readonly tags: readonly GenericTagLine[];
  readonly moreTags: number;
};
/** A NIP-88 poll (kind 1068) and the votes held for it: each person's latest, cast before `endsAt`. */
export type Poll = {
  /** In the author's order. `votes`: how many people chose it; `mine`: the reader did. */
  readonly options: readonly {
    readonly id: string;
    readonly segments: readonly Segment[];
    readonly votes: number;
    readonly mine: boolean;
  }[];
  readonly multiple: boolean;
  readonly endsAt?: Millis;
  /** People with a valid vote. With several choices the options add up to more. */
  readonly voters: number;
  /** Whether a relay has answered for the votes; `partial`: it held more than it sends at once. */
  readonly read: 'no' | 'yes' | 'partial';
};
export type PublishedCustomFeed = {
  readonly title: string;
  readonly json: string;
  readonly address: string;
  readonly identifier: string;
};
/** Direct reply target; unavailable references contain only identity and state. */
export type ReferenceState = 'ok' | UnavailableReferenceState;
/** Every reference state except 'ok', spelled out so the generated engine contract can read it. */
export type UnavailableReferenceState =
  | 'loading'
  | 'missing'
  | 'deleted'
  | 'expired'
  | 'muted'
  | 'error';
export type ReplyParent =
  | {
      readonly id: string;
      readonly state: 'ok';
      readonly author: Author;
      readonly excerpt: string;
      readonly note?: NoteRow;
    }
  | {
      readonly id: string;
      readonly state: UnavailableReferenceState;
      readonly author?: never;
      readonly excerpt?: never;
      readonly note?: never;
    };
export type NotificationReference =
  | {
      readonly id: string;
      readonly kind?: 'reply' | 'quote';
      readonly state: 'ok';
      readonly note: NoteRow;
    }
  | {
      readonly id: string;
      readonly kind?: 'reply' | 'quote';
      readonly state: UnavailableReferenceState;
      readonly note?: never;
    };

/** Exact direct event edge; cuts retain the next id without its body or write authority. */
export type EventContextLink = {
  readonly id: string;
  /** `zap`: a zap notification's zapped event, which can be any zappable public event (an article, say). */
  readonly relation: 'reply' | 'quote' | 'reaction' | 'repost' | 'zap';
} & (
  | { readonly state: 'ok'; readonly note: NoteRow }
  | { readonly state: UnavailableReferenceState | 'cut' | 'cycle'; readonly note?: never }
);

export type NoteRow = {
  /** Live exact-event context, independent of legacy terminal-note grouping. */
  readonly eventContext?: readonly EventContextLink[];
  /** If present, the retained profile representative rather than the terminal row id. */
  readonly eventContextRoot?: string;
  /** An act only when this row itself has that exact event id. */
  readonly selfAct?: ActRef;
  readonly customFeed?: PublishedCustomFeed;
  readonly face?: GenericFace;
  /** Kind 1068: drawn under the words. A poll without options has none and is only its words. */
  readonly poll?: Poll;
  readonly napplet?: NappletManifest & { readonly version?: string };
  /** Kind 30023 (and own 30024): the parsed article; the interface draws a card or the article view. */
  readonly article?: Article;
  readonly copyLink?: string;
  /** Exact public event as an nevent, with observed relay hints when available. */
  readonly shareEvent?: string;
  /** The event kind, absent for notes (1) and channel messages (42). */
  readonly eventKind?: number;
  /** Profile Reactions/Reposts only: the selected person's act, which also supplies this row's placement time. */
  readonly act?: ActRef;
  /** The terminal note's own time when profile activity uses the action's time for at. */
  readonly postAt?: Millis;
  /** The immediately targeted act; only the terminal note is rendered as the row. */
  readonly actOn?: ActRef;
  readonly previews?: readonly LinkPreview[];
  readonly kind: 'note';
  readonly key: RowKey;
  /** Event id (hex) of the note itself: for a repost row, the reposted note. */
  readonly id: string;
  /** `note1…` / `nevent1…` for copying, and the path of its web address (`/n/note1…`). */
  readonly bech32: string;
  readonly author: Author;
  readonly at: Millis;
  /** Absolute-time windows only: the verified reading time used to place the slot, including while covered. */
  readonly readingAt?: Millis;
  readonly segments: readonly Segment[];
  readonly media: readonly Media[];
  readonly quotes: readonly Quote[];
  /** What this note answers: who, and the first line of it (absent in a thread, where the parent is in view). */
  readonly replyTo?: ReplyParent;
  /** Present when the row is in the list because of reposts: the latest reposters first, and how many more. */
  readonly repostedBy?: {
    readonly actors: readonly Author[];
    readonly acts?: readonly (ActRef | null)[];
    readonly others: number;
    readonly at: Millis;
  };
  /** NIP-36: the reason as written ('' when none was given). The text and media stay covered until pressed. */
  readonly cw?: string;
  readonly counts: Counts;
  readonly reactions: readonly Reaction[];
  /** This row is in a profile's separate pinned section. */
  readonly pinned?: boolean;
  /** The reader's own state. */
  readonly mine: {
    readonly reposted: boolean;
    readonly bookmarked: boolean;
    /** Provider-authorized public zap by this window's reader. */
    readonly zapped?: boolean;
    readonly pinned?: boolean;
    /** The reader wrote it (delete is offered). */
    readonly own: boolean;
  };
  /** Hidden for a reason (interface-hidden.md): the row keeps its slot with no body, counts or controls. `detail` is
   * the reader's own matching mute entry; `revealable` says whether `note.reveal` may show it. */
  readonly hidden?: {
    /** muted-* is the viewer; their-muted-* is the viewed Home owner's public list. */
    readonly reason: string;
    readonly revealable?: boolean;
    readonly detail?: string;
  };
  /** Shown by `note.reveal` although hidden for this reason. */
  readonly revealed?: { readonly reason: string };
  /** The earliest NIP-40 expiry of this note or what it embeds; the transport never brings a held body back after it. */
  readonly expiresAt?: Millis;
  /** `thread` source only. `depth` 0 for ancestors and the focus, 1+ for replies. `parent` (additive): the id of
   * the note this one answers, also when that note is not known; absent for the note a thread starts from. */
  readonly thread?: {
    readonly role: 'ancestor' | 'focus' | 'reply';
    readonly depth: number;
    readonly parent?: string;
  };
  /** The client that wrote it, when tagged. */
  readonly client?: string;
  /** The `client` tag's handler, only when it is a well-formed kind-31990 coordinate (`31990:<hex>:<d>`). */
  readonly clientAddress?: string;
  /** Since version 4. The note is a channel message (kind 42): which channel, and its name ('' until known).
   * Present in every source; inside the channel's own list the interface does not repeat it. `replyTo` is set
   * only when the message answers another message, never for the channel itself. */
  readonly channel?: { readonly id: string; readonly name: string };
  /** Not confirmed by any relay yet (the reader's own note, just sent). */
  readonly pending?: boolean;
  /** While pending: the `noteKey` the page published it with, so its draft and this row are one post before the id is reported. */
  readonly noteKey?: string;
  readonly connecting?: boolean;
  readonly unconfirmed?: boolean;
};

export type ProfileRow = {
  readonly kind: 'profile';
  readonly key: RowKey;
  readonly author: Author;
  readonly banner?: string;
  readonly about: readonly Segment[];
  readonly website?: string;
  /** Lightning address, shown as text. */
  readonly lud16?: string;
  /** Absent: not known yet. The interface then shows no number (as it does for a partial 0). */
  readonly following?: number;
  readonly followers?: number;
  readonly notes?: number;
  /** Counts are lower bounds (see `Counts.partial`). */
  readonly partial: boolean;
  /** The reader follows them / they follow the reader / this is the reader. */
  readonly followed: boolean;
  readonly followsYou: boolean;
  readonly self: boolean;
  readonly muted: boolean;
  /** People the reader follows who follow this person: the first few, and how many more. */
  readonly knownFollowers?: { readonly actors: readonly Author[]; readonly others: number };
  /** When the profile was last changed, and the first note seen ("on Nostr since"). */
  readonly updatedAt?: Millis;
  readonly since?: Millis;
  /** The person's write relays (host names), for the curious. */
  readonly relays: readonly string[];
  /** Edit values for the active writable account's own row. About and the optional fields use published text,
   * including any NIP-05 `_@`. Public view snapshots omit these values. */
  readonly edit?: ProfileEdit;
  /** Other petnames and their owners’ profile labels, for a non-blocking duplicate warning. */
  readonly petnamePeers?: readonly (readonly [string, string])[];
};

export type PersonRow = {
  /** Account-scoped selection weight; zero excludes a muted person. Feeds stay chronological. */
  readonly weight?: number;
  readonly kind: 'person';
  readonly key: RowKey;
  readonly author: Author;
  /** First line of the profile's about text. */
  readonly about: string;
  readonly followed: boolean;
  readonly followsYou: boolean;
  readonly self: boolean;
};

export type NotificationRow = {
  readonly eventContext?: readonly EventContextLink[];
  readonly kind: 'notification';
  /** Full source note, when verified and visible. */
  readonly source?: NoteRow;
  readonly sourceId?: string;
  /** Parent or quoted event; its id remains available while the body is missing. */
  readonly reference?: NotificationReference;
  readonly key: RowKey;
  /** The earliest NIP-40 expiry of what it embeds or targets. */
  readonly expiresAt?: Millis;
  readonly type: NotificationType;
  /** Who did it: latest first. Several when the engine grouped the same action on the same note. */
  readonly actors: readonly Author[];
  readonly others: number;
  readonly at: Millis;
  /** Exact newest act per displayed actor, in actor order. */
  readonly acts?: readonly ActRef[];
  /** `reaction`: what they reacted with. */
  readonly emoji?: {
    readonly emoji: string;
    readonly url?: string;
    readonly address?: string;
    readonly set?: string;
  };
  /** `zap`: sats, and the comment sent with it. */
  readonly sats?: number;
  readonly zapReceipt?: ZapReceipt;
  readonly comment?: string;
  /** The reader's note it is about (reaction, repost, zap): opened by a press on the excerpt. */
  readonly target?: {
    readonly id: string;
    readonly excerpt: string;
    readonly media: number;
    /** The direct target note's first resolved event quote, at the ordinary quote-card depth. */
    readonly quote?: Quote;
    /** The reader's own reaction or repost immediately targeted by the new act. */
    readonly act?: ActRef;
  };
  /** Since version 14. The final note is unresolved; target stays absent and navigation uses an actor. */
  readonly pendingAct?: { readonly act: ActRef; readonly state: 'loading' | 'missing' | 'failed' };
  /** `mention`, `reply`: the note that mentions or answers, drawn as a full note. */
  readonly note?: NoteRow;
  /** Arrived after the reader last looked at notifications. */
  readonly unread: boolean;
};

/** One relay the engine knows. The `relays` source lists the reader's own list first (in the list's order), then
 * the other relays in use, then the rest. A relay taken off the reader's list stays a row (`why: 'unused'`, neither
 * `read` nor `write`) for as long as the engine knows it, so the interface can offer it again. */
export type RelayRow = {
  readonly kind: 'relay';
  readonly key: RowKey;
  readonly url: string;
  readonly state: 'connected' | 'connecting' | 'waiting' | 'failed' | 'idle';
  /** In use right now (a subscription or a publish depends on it). */
  readonly inUse: boolean;
  /** Why it is used or not, as a code the interface words: the reader's list, an author's outbox, a hint… */
  readonly why: 'yours' | 'outbox' | 'hint' | 'search' | 'unused' | 'failing' | 'blocked';
  /** The reader's own list says read / write. */
  readonly read: boolean;
  readonly write: boolean;
  /** Open subscriptions, events received this session, median round trip. */
  readonly subs: number;
  readonly events: number;
  readonly latencyMs?: number;
  /** Last error in the relay's or the browser's words, and when the next attempt is due. */
  readonly error?: string;
  readonly retryAt?: Millis;
  /** NIP-11 name and software, when fetched. */
  readonly name?: string;
  readonly software?: string;
  readonly authed?: boolean;
  // The head of a `relay` source: what the relay says about itself (NIP-11), bounded plain text.
  /** `unknown`: not asked or not answered yet; `missing`: asked, no readable document came. */
  readonly info?: 'unknown' | 'missing' | 'ready';
  readonly description?: string;
  readonly version?: string;
  readonly contact?: string;
  /** The operator's key from the document, as a person. */
  readonly admin?: Author;
  /** Advertised NIP numbers, ascending; advertisement is not proof of support. */
  readonly nips?: readonly number[];
  readonly limits?: readonly ('auth' | 'payment' | 'restricted')[];
  /** Minimum proof-of-work difficulty for writes. */
  readonly pow?: number;
};

export type MuteTarget =
  | { readonly k: 'person'; readonly pubkey: Pubkey }
  | { readonly k: 'word'; readonly word: string }
  | { readonly k: 'hashtag'; readonly tag: string }
  | { readonly k: 'thread'; readonly id: string };

export type MuteVisibility = 'public' | 'private';
export type MuteEdit = {
  readonly target: MuteTarget;
  readonly on: boolean;
  readonly visibility?: MuteVisibility;
};

export type MuteRow = {
  readonly kind: 'mute';
  readonly key: RowKey;
  readonly target: MuteTarget;
  readonly visibility?: MuteVisibility;
  /** `person`: who. `thread`: the first line of its root note. */
  readonly author?: Author;
  readonly excerpt?: string;
};

export type ServerRow = {
  readonly kind: 'server';
  readonly key: RowKey;
  readonly url: string;
  /** Upload protocol the engine found there. */
  readonly protocol: 'blossom' | 'nip96' | 'unknown';
  /** Fresh required-request evidence; unknown and optional failures have checked=false. */
  readonly ok: boolean;
  readonly checked?: boolean;
  readonly error?: Failure;
};

export type EmojiRow = {
  readonly kind: 'emoji';
  /** Owning list or set coordinate; independent of the image tag's provenance. */
  readonly source: string;
  readonly key: RowKey;
  /** Name of the set it belongs to ('' for the account's own list). */
  readonly set: string;
  readonly code: string;
  readonly url: string;
  /** NIP-51 coordinate of the image's set, when known. */
  readonly address?: string;
};

/** A labelled fact (`diagnostics`): event store size, protocol version, the worker kind in use. */
export type InfoRow = {
  readonly kind: 'info';
  readonly key: RowKey;
  readonly label: string;
  readonly value: string;
};

/** A public chat channel (NIP-28). Since version 4. */
export type ChannelRow = {
  readonly kind: 'channel';
  readonly key: RowKey;
  /** Event id (hex) of the channel's creation event (kind 40): what a `channel` query and the channel actions
   * name. */
  readonly id: string;
  /** `nevent1…` of the creation event, with relay hints: for copying and for handing the channel to someone. */
  readonly bech32: string;
  /** The latest metadata: kind 41 by the creator, else the creation event. `name` is '' until it is known: the
   * interface then shows a short form of `bech32`. */
  readonly name: string;
  readonly about: string;
  readonly picture?: string;
  /** Who created it. Absent until the creation event is known. */
  readonly creator?: Author;
  /** On the reader's list of channels (NIP-51 kind 10005). */
  readonly joined: boolean;
  /** The reader created it: `channel.save` with its `id` is offered. */
  readonly own: boolean;
  /** The newest message the engine knows: when, by whom, its first line. Absent: none known (yet). */
  readonly last?: { readonly at: Millis; readonly author: Author; readonly excerpt: string };
  /** Messages by others that arrived after the reader last saw the channel (`channel.seen`). Counted for joined
   * channels only (0 otherwise) and capped at 99, which the interface draws as "99+". */
  readonly unread: number;
};

export type AppletEvent = {
  readonly id: string;
  readonly pubkey: Pubkey;
  readonly created_at: number;
  readonly kind: number;
  readonly tags: readonly (readonly string[])[];
  readonly content: string;
  readonly sig: string;
};
export type NappletManifest = {
  readonly id: string;
  readonly createdAt: number;
  readonly author: Pubkey;
  readonly kind: 5129 | 15129 | 35129;
  readonly identifier: string;
  readonly hash: string;
  readonly title: string | null;
  readonly description: string;
  readonly servers: readonly string[];
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly reference: string;
  readonly shareReference?: string;
  readonly source: string | null;
  /** Signed t-tag values; absent on older persisted manifests. */
  readonly tags?: readonly string[];
};
export type NappletFault =
  | 'signature'
  | 'manifest'
  | 'artifact-size'
  | 'artifact-hash'
  | 'artifact-encoding'
  | 'artifact-unavailable'
  | 'busy';
export type NappletArtifact =
  | { readonly manifest: NappletManifest; readonly html: string }
  | { readonly fault: NappletFault };
export type NappletReactionTarget = {
  readonly id: string;
  readonly kind: NappletManifest['kind'];
  readonly author: Pubkey;
  readonly address?: string;
  readonly proof?: AppletEvent;
};
export type NappletOwnReaction = {
  readonly id: string;
  readonly key: string;
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
};
export type AppletEventRow = {
  readonly kind: 'applet-event';
  readonly key: RowKey;
  readonly event?: AppletEvent;
  readonly manifest?: NappletManifest;
  readonly nappletReaction?: NappletOwnReaction;
};

/** Public, verified profile detail rows; the main thread never parses the source events. */
export type ProfileDetailRow = { readonly kind: 'profile-detail'; readonly key: RowKey } & (
  | {
      readonly type: 'relay';
      readonly url: string;
      readonly read: boolean;
      readonly write: boolean;
    }
  | {
      readonly type: 'zap';
      readonly actor?: Author;
      readonly anonymous?: 'anonymous' | 'private';
      readonly amountMsat: string;
      readonly at: Millis;
      /** The recipient's wallet server could not be asked: shown, never counted, without `act`. */
      readonly unverified?: true;
      /** One `zap` link to what was zapped; absent when it was this person's profile. */
      readonly eventContext?: readonly EventContextLink[];
      /** The zap itself, to answer; absent when it names nobody. */
      readonly act?: ActRef;
    }
  | { readonly type: 'napplet'; readonly manifest: NappletManifest; readonly saved: boolean }
);
/** One NIP-58 badge in the `badges` source (docs/badges.md). The engine checked every award behind it: signed by the
 * badge's issuer, naming that badge alone and the person it is counted for. Fields after `issuer` come from the newest
 * retained definition (`defined`); until one is known the `identifier` stands in for the name. */
export type BadgeRow = {
  readonly kind: 'badge';
  /** The `30009:<issuer>:<d>` address. */
  readonly key: RowKey;
  readonly address: string;
  readonly naddr?: string;
  readonly identifier: string;
  readonly issuer: Author;
  readonly defined?: true;
  readonly name?: string;
  readonly description?: string;
  /** https only. `thumb` suits a 64px box at 2x; `image` is the full picture, for the detail. */
  readonly image?: string;
  readonly thumb?: string;
  /** A person's view: 'verified' (award checked), or a pinned badge whose award is 'checking' or 'missing'. */
  readonly status?: 'verified' | 'checking' | 'missing';
  /** A person's view: place in their profile-badges list (kind 10008, or the deprecated 30008). */
  readonly pinned?: number;
  readonly awardId?: string;
  /** The award (a person's view) or the newest award in scope (lists). Not `at`: badges are not placed in time. */
  readonly awardedAt?: Millis;
  /** Lists and the badge's own view: distinct recipients in scope among the retained awards. */
  readonly holders?: number;
  /** Lists: up to five of those recipients, newest award first. */
  readonly recent?: readonly Author[];
};
/** A badge's view: one recipient, after the badge's own row, newest award first. */
export type BadgeHolderRow = {
  readonly kind: 'badge-holder';
  readonly key: RowKey;
  readonly at: Millis;
  readonly person: Author;
  readonly awardId: string;
};

/** One zap in the `zaps` flow (since 32): the canonical provider-authorized receipt of one payment. Its signer is the
 * `nostrPubkey` of the recipient's verified Lightning address, and its signed request matches recipient, target and
 * amount. A republished receipt is the same payment and lists once. Receipts
 * that fail or still await that check are never rows; the state's `zapEvidence.unverified` counts those among the
 * latest raw receipts in scope (not all retained ones). `amountMsat`
 * is the invoice amount: the provider's word that it was paid, not independent proof of settlement. */
export type ZapFlowRow = {
  readonly kind: 'zap';
  readonly key: RowKey;
  readonly at: Millis;
  readonly amountMsat: string;
  /** Absent for anonymous and private zaps, which name nobody. */
  readonly sender?: Author;
  readonly anonymous?: 'anonymous' | 'private';
  readonly recipient: Author;
  /** The public comment of the request, at most 500 characters. */
  readonly comment?: string;
  /** `me` only: the recipient's wallet server could not be asked. Not a payment to count, and without `act`. */
  readonly unverified?: true;
  /** One `zap` link to what was zapped, as on its notification; absent for a zap of a person. */
  readonly eventContext?: readonly EventContextLink[];
  /** The zap itself, to answer; absent when it names nobody. */
  readonly act?: ActRef;
};
export type Row =
  | LiveRow
  | LiveChatRow
  | BadgeRow
  | BadgeHolderRow
  | ZapFlowRow
  | CalendarRow
  | FollowPackRow
  | ProfileDetailRow
  | FollowingActivityRow
  | AppletEventRow
  | EmojiSetRow
  | ChannelRow
  | NoteRow
  | ProfileRow
  | PersonRow
  | NotificationRow
  | RelayRow
  | MuteRow
  | ServerRow
  | EmojiRow
  | InfoRow;

/** A change to the rows of one window. Ops apply in order. */
export type PatchOp =
  /** New rows, placed before the row `before` (null: at the end of the window). */
  | { readonly op: 'insert'; readonly before: RowKey | null; readonly rows: readonly Row[] }
  /** A row changed (counts, a reaction, a loaded quote, a resolved name): the whole row again. */
  | { readonly op: 'update'; readonly row: Row }
  /** Deleted, muted, or no longer matching the query. */
  | { readonly op: 'remove'; readonly key: RowKey };

/** How a subscription is doing, for honest empty and loading states. */
export type SubState = {
  /** Since 41. Up to six known people per value, including exclusions. Zero means unresolved. */
  readonly searchPeople?: readonly {
    readonly key: 'from' | 'to';
    readonly value: string;
    readonly authors: readonly Author[];
    readonly count: number;
  }[];
  /** On emoji, the owner list names more distinct sets than the engine can read. */
  readonly limited?: boolean;
  readonly customFeedNotices?: readonly string[];
  /** Events that never became a trustworthy row in this list, per cause; `count` only for observed, exact totals. */
  readonly unshown?: readonly {
    readonly reason: 'invalid' | 'pruned' | 'undelivered' | 'unavailable-repost';
    readonly count?: number;
    readonly exact: boolean;
  }[];
  /** Receipt/read evidence is independent of the relay lifecycle below. For the `zaps` source the phase stays
   * 'ready' and `unverified` counts the receipts in scope that are not listed because no provider check accepted
   * them (not checked yet, refused, or malformed). */
  readonly zapEvidence?: ZapEvidence;
  /** `badges`, a person's view: claims left out because their award does not agree, and `muted` when the reader
   * muted that person, whose badges are then all left out (docs/badges.md). */
  readonly badges?: { readonly refused: number; readonly muted?: true };
  /** Public pin references still resolving, or resolved without a displayable event. Independent of relay phase. */
  readonly pins?: { readonly pending: number; readonly unavailable: number };
  readonly privateLists?: {
    readonly phase: 'loading' | 'ready' | 'failed' | 'unsupported';
    readonly pending: number;
    readonly failed: number;
    readonly error?: Failure['code'];
  };
  /** `cache`: showing what the device has, relays still being asked. `live`: relays answered and it is following.
   * `done`: a finite list was read to its end. `failed`: nobody could be asked; `error` says why. */
  readonly phase: 'cache' | 'live' | 'done' | 'failed';
  readonly relaysAsked: number;
  readonly relaysAnswered: number;
  /** When the newest row arrived, so a quiet feed can be told from a stuck one. */
  readonly lastArrival?: Millis;
  readonly error?: string;
};

// ───────────────────────────────────────── actions ─────────────────────────────────────────

/** What `upload` returns and a draft carries back: the NIP-92 imeta of a file. */
export type Uploaded = {
  readonly url: string;
  readonly type: 'image' | 'video' | 'audio';
  readonly mime: string;
  readonly w?: number;
  readonly h?: number;
  readonly sha256?: string;
  /** The hash of the file as sent, when the server converted it: NIP-96 deletes by this one. */
  readonly ox?: string;
  readonly alt?: string;
};

/** Explicit selection: a picker @ label or the unchanged text of a person address. */
export type Mention = {
  readonly start: number;
  readonly end: number;
  readonly pubkey: Pubkey;
  readonly label: string;
};
export type Draft = {
  readonly mentions?: readonly Mention[];
  readonly text: string;
  // engine-added 2026-11-15: 2
  readonly longForm?: {
    readonly identifier: string;
    readonly title?: string;
    readonly summary?: string;
    readonly image?: string;
    /** Kept from the first publication when an article is edited; absent: the engine uses the signing time. */
    readonly publishedAt?: Millis;
    readonly topics?: readonly string[];
    /** Kind 30024 (a draft on relays, public) instead of 30023. */
    readonly draft?: boolean;
  };
  // end engine-added
  /** Since version 4: a message in this channel (kind 42; the channel's id). With `replyTo`: an answer to that
   * message inside the channel. A draft whose `replyTo` is a channel message is published into that message's
   * channel even without this field (a reply written from a thread or a notification). */
  readonly channel?: string;
  /** Since version 36: a NIP-53 chat message (kind 1311) for the activity at this 30311 coordinate. Not combined
   * with `channel` or `replyTo`. */
  readonly live?: string;
  /** Answer to this note (event id). */
  readonly replyTo?: string;
  /** Event ID or kind-0 naddr. The engine appends the reference and quote tags. */
  readonly quote?: string;
  readonly media?: readonly Uploaded[];
  /** Content warning: the reason ('' for a warning without one). */
  readonly cw?: string;
  /** Custom emoji used in the text. */
  readonly emoji?: readonly Emoji[];
};

export type Publish =
  | {
      readonly k: 'applet';
      readonly kind: number;
      readonly content: string;
      readonly tags: readonly (readonly string[])[];
    }
  | {
      readonly k: 'customFeed';
      readonly identifier: string;
      readonly title: string;
      readonly feed: CustomFeed;
    }
  | {
      readonly k: 'note';
      readonly draft: Draft;
      readonly noteKey?: string;
      readonly handoff?: { readonly unsigned: string; readonly signed: string };
    }
  | { readonly k: 'repost'; readonly id: string }
  /** `emoji`: Unicode, or `:code:` with `url`. */
  | {
      readonly k: 'reaction';
      readonly id: string;
      readonly emoji: string;
      readonly url?: string;
      readonly address?: string;
    }
  | {
      readonly k: 'nappletReaction';
      readonly target: NappletReactionTarget;
      readonly emoji: string;
      readonly url?: string;
      readonly address?: string;
    }
  | { readonly k: 'nappletUnreact'; readonly ids: readonly string[] }
  | CalendarRsvpPublish
  /** The reader's vote on the poll `id`: ids of its options, one unless `multiple`. A later vote replaces it. */
  | { readonly k: 'vote'; readonly id: string; readonly options: readonly string[] }
  /** Deletes the reader's own event: a note, their repost of `id` (`of: 'repost'`) or their reaction to it. */
  | {
      readonly k: 'delete';
      readonly id: string;
      readonly of?: 'note' | 'repost' | 'reaction';
      readonly emoji?: string;
      /** Reaction image URL, or '' for a reaction rendered as text. */
      readonly url?: string;
    };

export type ProfileEdit = {
  readonly name: string;
  readonly about: string;
  readonly picture?: string;
  readonly banner?: string;
  readonly nip05?: string;
  readonly website?: string;
  readonly lud16?: string;
};

/** The metadata of a channel as the reader edits it (NIP-28 kind 40 and 41 content). */
export type ChannelEdit = {
  readonly name: string;
  readonly about: string;
  readonly picture?: string;
};

export type RelayEntry = { readonly url: string; readonly read: boolean; readonly write: boolean };

/** Every action is answered by exactly one `result`. */
export type Action =
  | EmojiEdit
  | EmojiSetMutation
  | { readonly a: 'emoji.retry'; readonly as: Pubkey; readonly id: string }
  | {
      readonly a: 'push.request';
      readonly as: Pubkey;
      readonly mode: 'save' | 'remove' | 'test';
      readonly body: string;
    }
  | { readonly a: 'link.check'; readonly route: 'n' | 'p' | 'a' | 't'; readonly ref: string }
  /** A note's client handler, asked on a press: `clientInfo` when the newest 31990 of that author and d verifies. */
  | { readonly a: 'client.info'; readonly address: string }
  /** Shows (or hides again) one hidden note in one subscription, in its slot; idempotent. */
  | {
      readonly a: 'note.reveal';
      readonly sub: SubId;
      readonly key: RowKey;
      readonly reveal: boolean;
    }
  | { readonly a: 'zap.invoice'; readonly as: Pubkey; readonly intent: ZapInvoiceInput }
  | { readonly a: 'wallet.connect'; readonly as: Pubkey; readonly uri: string }
  | { readonly a: 'wallet.disconnect'; readonly as: Pubkey }
  | { readonly a: 'wallet.balance'; readonly as: Pubkey }
  | {
      readonly a: 'wallet.pay';
      readonly as: Pubkey;
      readonly requestId: string;
      readonly paymentHash: string;
    }
  | { readonly a: 'lists.retry'; readonly as: Pubkey }
  /** Register a mounted private editor before allowing input; closed leases cannot hold a lock. */
  | {
      readonly a: 'dm.editor';
      readonly as: Pubkey;
      readonly editor: string;
      readonly open: boolean;
      readonly dirty?: boolean;
    }
  | { readonly a: 'dm.send'; readonly as: Pubkey; readonly draft: DmDraft }
  | { readonly a: 'dm.seen'; readonly as: Pubkey; readonly conversation: string }
  | { readonly a: 'dm.relays.save'; readonly as: Pubkey; readonly relays: readonly string[] }
  | { readonly a: 'dm.draft.load'; readonly as: Pubkey; readonly tab: string }
  | {
      readonly a: 'dm.draft.save';
      readonly as: Pubkey;
      readonly tab: string;
      readonly state: DmDraftState;
      readonly expected?: string;
    }
  | {
      readonly a: 'dm.draft.clear';
      readonly as: Pubkey;
      readonly tab: string;
      readonly expected?: string;
    }
  | { readonly a: 'account.importEncrypted'; readonly key: string; readonly password: string }
  | { readonly a: 'account.unlock'; readonly pubkey: Pubkey; readonly password: string }
  | { readonly a: 'account.lock'; readonly pubkey: Pubkey }
  | {
      readonly a: 'account.exportEncrypted';
      readonly pubkey: Pubkey;
      readonly password: string;
      readonly logN?: number;
    }
  | { readonly a: 'publish'; readonly as: Pubkey; readonly what: Publish }
  | { readonly a: 'follow'; readonly as: Pubkey; readonly pubkey: Pubkey; readonly on: boolean }
  | FollowManyAction
  | {
      readonly a: 'petname.set';
      readonly as: Pubkey;
      readonly pubkey: Pubkey;
      readonly name: string;
    }
  /** `on: false` takes a mute back. Either way the `mutes` rows and every open list are patched at once. */
  | ({ readonly a: 'mute'; readonly as: Pubkey } & MuteEdit)
  | { readonly a: 'mute.edit'; readonly as: Pubkey; readonly edits: readonly MuteEdit[] }
  | { readonly a: 'traffic.reset' }
  | { readonly a: 'bookmark'; readonly as: Pubkey; readonly id: string; readonly on: boolean }
  /** Change one public pin in the latest verified own list; Undo sends its inverse. */
  | { readonly a: 'pin'; readonly as: Pubkey; readonly id: string; readonly on: boolean }
  /** `bytes` is transferred, not copied. Answered by `progress` messages and a `result` with `uploaded`. */
  | {
      readonly a: 'upload';
      /** One explicit destination; absent uses the first configured server. */
      readonly server?: string;
      readonly as: Pubkey;
      readonly name: string;
      readonly mime: string;
      readonly bytes: ArrayBuffer;
    }
  | {
      readonly a: 'media.delete';
      readonly as: Pubkey;
      readonly url: string;
      readonly sha256: string;
    }
  | { readonly a: 'profile.save'; readonly as: Pubkey; readonly profile: ProfileEdit }
  /** Replaces the reader's relay list (NIP-65) with `relays`, in this order. An entry with neither `read` nor
   * `write` is dropped; an address that is not `ws(s)://host[/path]` fails the whole action with `rejected`. The
   * `relays` rows are patched at once (before any relay has confirmed the new list) and `status` is sent again. */
  | { readonly a: 'relays.save'; readonly as: Pubkey; readonly relays: readonly RelayEntry[] }
  /** Replaces the media server list with `servers` (`https://host[/path]`), the preferred one first; anything
   * else fails with `rejected`. The `media-servers` rows are patched at once. */
  | { readonly a: 'servers.save'; readonly as: Pubkey; readonly servers: readonly string[] }
  /** Recheck required NIP-96 discovery or optional BUD-06; never uploads bytes. */
  | { readonly a: 'servers.check'; readonly server: string }
  /** Marks notifications read up to now. */
  | { readonly a: 'seen'; readonly as: Pubkey }
  /** The reader has dealt with `Account.followDrop`: it goes, and that loss is never told again. Since version 40. */
  | { readonly a: 'follow-drop.told'; readonly as: Pubkey }
  // Channels (NIP-28), since version 4.
  /** Puts a channel on the reader's list (NIP-51 kind 10005, at its end) or takes it off. Every channel row is
   * patched at once, before a relay has confirmed the list. */
  | { readonly a: 'channel.join'; readonly as: Pubkey; readonly id: string; readonly on: boolean }
  /** Without `id`: creates a channel (kind 40) and puts it on the reader's list; the result's `id` is the new
   * channel. With `id`: replaces the metadata of the reader's own channel (kind 41); for someone else's channel it
   * fails with `rejected`. An empty `name` fails with `rejected`. */
  | {
      readonly a: 'channel.save';
      readonly as: Pubkey;
      readonly id?: string;
      readonly channel: ChannelEdit;
    }
  /** The reader has seen this channel up to now: its `unread` becomes 0 in every channel row. Kept on the device;
   * nothing is published. */
  | { readonly a: 'channel.seen'; readonly as: Pubkey; readonly id: string }
  // Accounts. Keys never cross to the interface except through `account.add` (typed by the reader).
  | {
      readonly a: 'account.add';
      readonly how: 'extension' | 'create' | 'pair-start' | 'pair-cancel';
    }
  | { readonly a: 'account.add'; readonly how: 'key'; readonly key: string } // nsec, npub or bunker address
  | { readonly a: 'account.replace'; readonly token: string; readonly accept: boolean }
  /** The secret key of a `local` account as `nsec1…`, in the result's `key`: asked for only when the reader presses
   * "Back up key" (and once right after `create`). Any other signer fails with `unsupported`. Since version 2. */
  | { readonly a: 'account.key'; readonly pubkey: Pubkey }
  | { readonly a: 'account.use'; readonly pubkey: Pubkey }
  | { readonly a: 'account.remove'; readonly pubkey: Pubkey };

/** One relay's answer to a publish. */
export type Delivery = {
  readonly url: string;
  readonly state: 'pending' | 'ok' | 'failed' | 'timeout';
  /** The relay's own words for a refusal. */
  readonly message?: string;
};

export type NoteOutboxStatus = {
  readonly committed?: boolean;
  readonly account: Pubkey;
  readonly key: string;
  readonly id: string;
  readonly phase: 'sending' | 'retrying' | 'refused' | 'sent' | 'discarded';
  readonly attempts: number;
  readonly retryReady?: boolean;
  readonly delivery: readonly Delivery[];
};

export type Failure = {
  /** Stable code the interface words; `message` carries detail from outside (a relay, a server, the signer). */
  readonly code:
    | 'signed-out'
    | 'account-replacement'
    | 'read-only'
    | 'signer-refused'
    | 'cancelled'
    | 'signer-timeout'
    | 'signer-missing'
    | 'no-relays'
    | 'relay-unreachable'
    | 'rejected'
    | 'emoji-duplicate'
    | 'invalid-emoji'
    | 'invalid-emoji-set'
    | 'stale-list'
    | 'list-edit-pending'
    | 'too-large'
    | 'unsupported'
    | 'offline'
    | 'zap-endpoint-unreachable'
    | 'zap-no-address'
    | 'zap-amount-refused'
    | 'zap-bad-invoice'
    | 'zap-invoice-refused'
    | 'not-found'
    | 'internal'
    | 'push-remove'
    | 'upload-network'
    | 'upload-timeout'
    | 'upload-payment'
    | 'upload-response'
    | 'upload-discovery'
    | 'wallet-unavailable'
    | 'wallet-refused'
    | 'wallet-uncertain';
  readonly message?: string;
};

export type WriteRelayList = {
  readonly id: string;
  readonly at: number;
  readonly urls: readonly string[];
  readonly readOnly?: readonly string[];
};

export type Account = {
  /** Evidence for observed encrypted mutes used by the compatible unread count. Unknown does not prompt. */
  readonly privateLists?: {
    readonly phase: 'unknown' | 'loading' | 'ready' | 'failed' | 'unsupported';
    readonly pending: number;
    readonly failed: number;
    readonly error?: Failure['code'];
  };
  /** Observed, signature-verified kind-10050 inbox relays; absent while unknown. */
  readonly inbox?: readonly string[];
  readonly writeRelays?: WriteRelayList;
  readonly locked?: boolean;
  readonly encrypted?: boolean;
  readonly author: Author;
  readonly wallet?: {
    readonly name: string;
    readonly canBalance: boolean;
    readonly balanceMsat?: number;
  };
  readonly signer: 'local' | 'extension' | 'remote' | 'none';
  /** Unknown receipt authorization/read overflow is not a verified empty inbox. */
  readonly unreadZap?: ZapEvidence;
  /** Notifications that arrived since `seen`. */
  readonly unread: number;
  /** The follow list became much smaller by a change not made on this device: its sizes before and after. Kept until
   * `follow-drop.told` or until the list is whole again. Since version 40. */
  readonly followDrop?: { readonly from: number; readonly to: number };
};

/** Network and device facts the interface can see and the engine cannot. */
export type Hint = {
  /** Action request IDs whose composer results are still displayed. At most 128. */
  readonly deliveryWatches?: readonly ReqId[];
  /** Subscriptions whose tab is in front; the others may be paused. */
  readonly visibleSubs: readonly SubId[];
  /** Subscription in the tile receiving keyboard input, when it has one. */
  readonly focusedSub?: SubId;
  readonly pageHidden: boolean;
  /** No input for a few minutes. */
  readonly idle: boolean;
  readonly saveData: boolean;
  readonly effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
  readonly deviceMemory?: number;
  readonly sinceScrollMs?: number;
  readonly sinceInputMs?: number;
  readonly scrollRowsPerS?: number;
};

/** Engine-side settings. The interface stores settings and sends the whole object whenever one changes. */
export type EngineConfig = {
  /** Since version 5. Default on; data saver always disables it. */
  readonly linkPreviews?: boolean;
  // engine-added 2026-11-15: 2
  /** Include the lava89 client tag on authored events (default true). */
  readonly clientTag?: boolean;
  /** Scope clientTag to this device account. Omit for the device default. */
  readonly clientTagAccount?: Pubkey;
  /** A visitor's Global folds repeated content and floods from one author (default true). */
  readonly signedOutGlobalFilter?: boolean;
  // end engine-added
  /** Interface language, for the engine's language heuristics. */
  readonly language: string;
  /** Hide notes the engine judges to be repeated or spam (shown as one quiet line each). */
  readonly heuristics: boolean;
  /** Fetch link and media metadata ahead of the viewport. */
  readonly prefetch: boolean;
  /** The mock only: arrivals on a timer, or a still world for screenshots and tests. `slow`: a note whose text
   * holds `when` is signed `sign` ms late and its relays answer `relays` ms late (a rare outlier among sends); an
   * emoji set whose title holds it has its relays answer `relays` ms late.
   * `emoji: 'none'`: the reader has no custom emoji list; `'many-sets'`: it names more sets than the engine reads. */
  readonly mock?: {
    readonly live: boolean;
    readonly accounts?: 'none';
    readonly emoji?: 'none' | 'many-sets';
    readonly follows?: 'none';
    readonly slow?: { readonly when: string; readonly sign?: number; readonly relays?: number };
    /** A long thread and one whose first note answers a missing note (the thread scenes). */
    readonly threads?: boolean;
    /** Relay text far past any sane length: names, addresses, words, labels (`mock/fixtures-stress.ts`). */
    readonly stress?: boolean;
    /** Acts as an old cache gave them, with no exact id: the act controls are drawn disabled. */
    readonly legacyActs?: boolean;
    /** Follow care's probe: one relay holds a newer list, or the older copy names many people. */
    readonly followCare?: 'newer' | 'many';
    /** The wallet state the mock serves: a key of `mock/wallet-fixtures.ts` (default `ready`). */
    readonly wallet?: string;
    /** How the first mock account signs (default local), for screens that depend on the signer. */
    readonly signer?: 'local' | 'extension' | 'remote' | 'none';
    /** Unpayable invoice fixture with an injected, delayed receipt. */
    readonly zapReceiptAfterMs?: number;
    /** Past the visible bounds: a 4,200-emoji set in the reader's list and 70 receipts on each zapped note. */
    readonly volume?: boolean;
  };
};

// ───────────────────────────────────────── messages ─────────────────────────────────────────

/** Only the short-lived connect URI crosses the Worker boundary, never its private key. */
export type SignerPairing =
  | { readonly phase: 'idle' | 'expired' }
  | { readonly phase: 'waiting'; readonly uri?: string; readonly expiresAt: number };

export type SignerAuthorization = {
  readonly id: string;
  readonly peer: Pubkey;
  readonly method:
    | 'connect'
    | 'get_public_key'
    | 'sign_event'
    | 'nip44_encrypt'
    | 'nip44_decrypt'
    | 'nip04_decrypt';
  readonly url: string;
  readonly expiresAt: number;
  readonly account?: Pubkey;
  readonly actionReq?: ReqId;
};

/** Held public rendering references; these never establish event or author authority. */
export type PublicCacheHoldRow = {
  readonly key: RowKey;
  readonly id?: string;
  readonly profiles?: readonly { readonly pubkey: Pubkey; readonly id: string }[];
  readonly quotes?: readonly { readonly id: string }[];
};
export type PublicCacheReconcile = {
  readonly t: 'cache.reconcile';
  readonly sub: SubId;
  readonly removedKeys: readonly RowKey[];
  readonly invalidProfileIds: readonly string[];
  readonly removedQuoteIds: readonly string[];
};

// Finite avatar.want/close requests own exact URLs. Ready carries a structured-cloned Blob, never a row/snapshot field.
// retained:false is usable without persistence; fallback uses the original/letter rule, deferred retries, rejected stops.
export type AvatarOutput = {
  readonly t: 'avatar';
  readonly req: string;
  readonly result:
    | { readonly status: 'ready'; readonly retained: boolean }
    | { readonly status: 'fallback'; readonly uniform: boolean }
    | { readonly status: 'deferred'; readonly retryMs: number }
    | { readonly status: 'rejected' };
  readonly blob?: Blob;
  readonly image?: {
    readonly edge: number;
    readonly sourceWidth: number;
    readonly sourceHeight: number;
    readonly bytes: number;
    readonly mime: string;
  };
};

export type SyncRecord = {
  readonly tag: string;
  readonly at: number;
  readonly id: string;
  readonly content: unknown;
};
export type SyncOperation =
  | {
      readonly op: 'read';
      readonly tags: readonly string[];
      readonly known?: Readonly<Record<string, string>>;
    }
  | {
      readonly op: 'write';
      readonly tag: string;
      readonly content: unknown;
      readonly after?: Pick<SyncRecord, 'at' | 'id'>;
      readonly intentAt?: number;
    };

export type ToEngine =
  | FollowCareInput
  | ActionWindowInput
  | { readonly t: 'wallet.watch'; readonly req: ReqId; readonly account: Pubkey }
  | { readonly t: 'wallet.close'; readonly req: ReqId }
  | {
      readonly t: 'wallet.command';
      readonly req: ReqId;
      readonly account: Pubkey;
      readonly command: WalletCommand;
    }
  | { readonly t: 'trending.start'; readonly req: ReqId; readonly query: TrendingQuery }
  | { readonly t: 'trending.cancel'; readonly req: ReqId }
  | { readonly t: 'activity'; readonly req: ReqId; readonly query: ActivityQuery }
  | { readonly t: 'activity.close'; readonly req: ReqId }
  | {
      readonly t: 'sync.request';
      readonly req: ReqId;
      readonly account: string;
      readonly operation: SyncOperation;
    }
  | { readonly t: 'sync.cancel' }
  | {
      readonly t: 'sync.persisted';
      readonly req: ReqId;
      readonly id: string;
      readonly saved: boolean;
    }
  | {
      readonly t: 'sync.signer.reply';
      readonly call: string;
      readonly value?: string;
      readonly error?: string;
    }
  | { readonly t: 'emoji.history'; readonly req: ReqId; readonly account: Pubkey }
  | { readonly t: 'emoji.history.close'; readonly req: ReqId }
  | { readonly t: 'note.outbox'; readonly account: Pubkey; readonly keys: readonly string[] }
  | {
      readonly t: 'note.authorize';
      readonly req: ReqId;
      readonly token: number;
      readonly deadline: Millis;
    }
  | { readonly t: 'note.cancel'; readonly req: ReqId }
  | { readonly t: 'note.discard'; readonly account: Pubkey; readonly key: string }
  | {
      readonly t: 'note.wake';
      readonly online?: boolean;
      readonly key?: never;
      readonly account?: never;
    }
  | { readonly t: 'note.wake'; readonly key: string; readonly account: Pubkey }
  | {
      readonly t: 'media.observed';
      readonly observation: import('../shared/media-observation.ts').ImageObservation;
    }
  | {
      readonly t: 'avatar.want';
      readonly req: string;
      readonly url: string;
      readonly observePublic?: boolean;
      /** Where the face is: 0 or absent on screen, 1 the next rows, 2 further along. Orders queued work only. */
      readonly rank?: number;
    }
  | { readonly t: 'avatar.close'; readonly req: string }
  | { readonly t: 'cache.hold'; readonly sub: SubId; readonly rows: readonly PublicCacheHoldRow[] }
  | { readonly t: 'storage.inspect'; readonly req: ReqId }
  | { readonly t: 'storage.close'; readonly req: ReqId }
  | { readonly t: 'signer.pairing.watch' }
  | { readonly t: 'signer.auth.cancel'; readonly id: string; readonly reason?: 'unsupported' }
  | { readonly t: 'check.start'; readonly req: ReqId; readonly query: CheckQuery }
  | { readonly t: 'check.close'; readonly req: ReqId }
  | { readonly t: 'zap.quote'; readonly req: ReqId; readonly query: ZapQuoteInput }
  | { readonly t: 'zap.receipts'; readonly req: ReqId; readonly query: ZapReceiptInput }
  | { readonly t: 'zap.close'; readonly req: ReqId }
  | { readonly t: 'dm.flushed'; readonly req: ReqId; readonly ok: boolean }
  | { readonly t: 'upload.cancel'; readonly req: ReqId }
  | {
      readonly t: 'dm.open';
      readonly sub: SubId;
      readonly query: DmQuery;
      /** Initial visibility is atomic with opening; omitted means visible. */
      readonly visible?: boolean;
    }
  | { readonly t: 'dm.close'; readonly sub: SubId }
  | { readonly t: 'dm.visible'; readonly sub: SubId; readonly visible: boolean }
  | { readonly t: 'dm.more'; readonly sub: SubId }
  | {
      readonly t: 'crypted';
      readonly req: ReqId;
      readonly value?: string;
      readonly error?:
        | 'rate-limited'
        | 'signer-missing'
        | 'signer-refused'
        | 'signer-timeout'
        | 'unsupported'
        | 'rejected'
        | 'too-large';
    }
  /** Since version 5. Near, uncovered note ids only, lowest priority; an empty list releases wants. */
  | { readonly t: 'preview'; readonly sub: SubId; readonly ids: readonly string[] }
  | { readonly t: 'references'; readonly sub: SubId; readonly ids: readonly string[] }
  /** Since version 9. Current delivered row key; null restores the window-anchor fallback. */
  | { readonly t: 'reading'; readonly sub: SubId; readonly key: string | null }
  // engine-added 2026-11-15: 4
  | { readonly t: 'stats'; readonly req: ReqId }
  // end engine-added
  // engine-added 2026-11-15: 5
  | { readonly t: 'rowAtTime'; readonly req: ReqId; readonly sub: SubId; readonly at: Millis }
  /** Since version 19. Parses a draft's Markdown exactly as a published article is parsed (for the editor's
   * preview), mention names from the store. Answered once by `article.preview`. */
  | { readonly t: 'article.preview'; readonly req: ReqId; readonly markdown: string }
  | {
      readonly t: 'napplet.artifact';
      readonly req: ReqId;
      readonly event: AppletEvent;
      readonly bundled?: string;
      readonly account?: Pubkey;
    }
  | { readonly t: 'napplet.artifact.close'; readonly req: ReqId }
  | { readonly t: 'napplet.manifests'; readonly events: readonly AppletEvent[] }
  // end engine-added
  | { readonly t: 'configure'; readonly config: EngineConfig }
  /** Replaces bootstrap relay usage; at most eight. Independent of EngineConfig. */
  | {
      readonly t: 'relays';
      readonly relays: readonly (RelayEntry & { readonly search: boolean })[];
      readonly account?: Pubkey;
      readonly cached?: WriteRelayList;
      readonly defaults?: readonly string[];
      readonly usesDefaults?: boolean;
    }
  /** Send every 20s; after 180s without contact the engine releases this client. */
  | { readonly t: 'heartbeat'; readonly wake?: boolean; readonly probe?: number }
  | { readonly t: 'detach' }
  /** Answer to getPublicKey; exactly one of pubkey or error. */
  | {
      readonly t: 'publicKey';
      readonly req: ReqId;
      readonly pubkey?: Pubkey;
      readonly error?: 'signer-missing' | 'signer-refused' | 'cancelled';
    }
  | { readonly t: 'hint'; readonly hint: Hint }
  | {
      readonly t: 'open';
      readonly sub: SubId;
      readonly query: Query;
      readonly referenceViewport?: boolean;
      readonly visible?: boolean;
      /** The transport restores this keyed window as the first snapshot on a replacement port. */
      readonly window?: {
        readonly anchor: { readonly key: RowKey };
        readonly before: number;
        readonly after: number;
        readonly retainAbove?: boolean;
        readonly liveAbove?: boolean;
      };
    }
  | { readonly t: 'close'; readonly sub: SubId }
  | { readonly t: 'retryHistory'; readonly sub: SubId }
  /** Asks for the rows around `anchor`: up to `before` rows above it and `after` rows from it downwards (the
   * anchor row itself counts as the first of `after`). Answered by `rows`; replaces any earlier window. */
  | {
      readonly t: 'window';
      readonly sub: SubId;
      readonly anchor: Anchor;
      readonly before: number;
      readonly after: number;
      // engine-added 2026-11-15: 5
      /** Retain up to 6000 cached rows above the anchor while extending below. */
      readonly retainAbove?: boolean;
      // end engine-added
      /** Let incoming rows fill the explicit before budget, including grouped rows. */
      readonly liveAbove?: boolean;
      /** A top window keeps this previously delivered tail while following arrivals. */
      readonly headThrough?: RowKey;
    }
  | {
      readonly t: 'act';
      readonly req: ReqId;
      readonly action: Action;
      /** Transport-owned monotonic enqueue metadata for public signing actions. */
      readonly signingTiming?: {
        readonly at: number;
        readonly hidden: boolean;
        readonly boot: boolean;
        readonly restart: boolean;
      };
    }
  /** Answer to `sign`: the signed event as JSON text, or why not. */
  | { readonly t: 'signed'; readonly req: ReqId; readonly event?: string; readonly error?: string };

// engine-added 2026-11-15: 4
export type SigningSample = {
  readonly kind: number;
  readonly signer: 'local' | 'extension' | 'remote' | 'unknown';
  readonly enqueueMs: number;
  readonly receivedMs: number;
  readonly startMs: number | null;
  readonly responseMs: number | null;
  readonly signedMs: number | null;
  readonly publishedMs: number | null;
  readonly finishedMs: number | null;
  readonly hidden: boolean;
  readonly boot: boolean;
  readonly restart: boolean;
  readonly cacheBusyAtReceipt: boolean;
  readonly accountBusyAtReceipt: boolean;
  readonly overlapping: readonly {
    readonly phase:
      | 'ingest'
      | 'verify'
      | 'plan'
      | 'render'
      | 'timeline'
      | 'output'
      | 'cache'
      | 'idb'
      | 'sync'
      | 'boot'
      | 'keyOperation';
    readonly totalMs: number;
    readonly queuedMs: number;
  }[];
};
export type TrafficCounts = {
  readonly bytesIn: number;
  readonly bytesOut: number;
  readonly eventsReceived: number;
  readonly eventsSent: number;
};
export type TrafficStats = {
  readonly startedAt: Millis;
  readonly total: TrafficCounts;
  readonly relays: readonly ({ readonly url: string } & TrafficCounts)[];
};
export type EngineStats = {
  /** Cumulative Nostr WebSocket text payloads on this device. */
  readonly traffic?: TrafficStats;
  /** Browser extension calls in this page. The client adds this when it receives Worker stats. */
  readonly extensionSigner?: {
    readonly available: boolean;
    readonly pending: number;
    readonly latencyMs: number | null;
    readonly callsPerMinute: number;
    readonly timeouts: number;
  };
  /** Public-event timings in the current Worker only. All timestamps use its monotonic clock. */
  readonly signing?: {
    readonly recent: readonly SigningSample[];
    readonly slow: readonly SigningSample[];
    readonly lastUnlockMs: number | null;
  };
  /** At most 256 logical requests; wireId groups filters sharing one envelope. */
  readonly requests?: readonly {
    readonly id: string;
    readonly relay: string;
    readonly wireId: string;
    readonly purpose:
      | 'focused'
      | 'visible'
      | 'history'
      | 'notifications'
      | 'own'
      | 'hydration'
      | 'prefetch';
    readonly priority: number;
    readonly weight: number;
    readonly received: number;
    readonly sent: boolean;
    readonly complete: boolean;
    readonly members: number;
  }[];
  readonly relays: readonly {
    readonly url: string;
    readonly state: string;
    readonly connectedSince: Millis | null;
    readonly readRule?: 'reader' | 'search' | 'hint' | 'unused';
    readonly route?: 'reading' | 'writing' | 'both' | 'search' | 'own' | 'unused';
    readonly followedCovered?: number;
    readonly firstEventMs?: number | null;
    /** Null when an inactive route has no retained transport observation. */
    readonly requestUses?: number | null;
    readonly readTimeouts?: number | null;
    readonly weight?: number | null;
    readonly eventsReceived: number;
    readonly duplicatesDropped: number;
    readonly openSubscriptions: number;
    readonly bytesIn: number;
    readonly bytesOut: number;
    readonly lastError: string | null;
    readonly latencyMs: number | null;
    /** Delivery counts across the last 32 publications; absent on older engines. */
    readonly publishPlanned?: number;
    readonly publishAccepted?: number;
    readonly publishFailed?: number;
    readonly publishOwnSkipped?: number;
    readonly publishInboxSkipped?: number;
    readonly publishCapacitySkipped?: number;
    readonly publishPending?: number;
  }[];
  /** Last 32 publications in this engine session, including excluded destinations. */
  readonly recentPublications?: readonly {
    readonly id: string;
    readonly kind: number;
    readonly at: Millis;
    readonly unresolvedRecipients?: number;
    readonly timing?: readonly {
      readonly url: string;
      readonly routeIndex: number;
      readonly wire: {
        readonly firstEvent: Millis | null;
        readonly lastEvent: Millis | null;
        readonly events: number;
        readonly firstOk: Millis | null;
        readonly lastOk: Millis | null;
        readonly accepted: boolean | null;
      };
    }[];
    readonly deliveries: readonly {
      readonly url: string;
      readonly rule: 'own' | 'inbox' | 'reply' | 'delete';
      readonly state: 'pending' | 'accepted' | 'rejected' | 'timeout' | 'skipped';
      readonly reason?: 'own-cap' | 'person-cap' | 'inbox-cap' | 'capacity';
    }[];
  }[];
  readonly totals: {
    readonly eventsStored: number;
    readonly cacheBytes: number;
    readonly subscriptions: number;
    /** Rows available at open; network counts accepted events this session. */
    readonly servedFromCache: number;
    readonly servedFromNetwork: number;
  };
  readonly orchestration: {
    readonly relaysCoveringFollowSet: number;
    /** Currently shared request memberships saved by coalescing. */
    readonly requestsCoalesced: number;
  };
};
// end engine-added
/** Protocol 5: exact cached note counts, UTC month starts, newest first. No relay estimates.
 * Positions name ordinals within those months, independent of the loaded window. */
export type Timeline = {
  readonly anchor?: RowKey;
  readonly newest: Millis;
  readonly oldest: Millis;
  readonly months: readonly { readonly at: Millis; readonly count: number }[];
  readonly positions: readonly {
    readonly key: RowKey;
    readonly month: Millis;
    readonly offset: number;
    /** Time of the matching original or repost that placed this row in the window. */
    readonly at?: Millis;
  }[];
  readonly supported: boolean;
  readonly older: boolean;
  /** Home's current relay pages cannot extend the oldest admitted point. */
  readonly olderStalled?: boolean;
  /** Local days of the engine's zone, newest first: one part per local day per UTC month, so a day that crosses a
   * UTC month has two parts with the same `at`, the newer first. `offset` is the ordinal of the part's newest note
   * in `month`, `count` its notes. Past 400 occupied days, only the newest 400 (docs/interface-time.md). */
  readonly days?: readonly {
    readonly at: Millis;
    readonly month: Millis;
    readonly offset: number;
    readonly count: number;
  }[];
  /** Complete occupied local five-minute buckets for the densest named days, newest first.
   * A local bucket can be split across UTC months. Entries are [start, month, first ordinal, count]. */
  readonly clock?: readonly (readonly [Millis, Millis, number, number])[];
  /** The IANA zone for days and clock; the interface uses them only in the page's own zone. */
  readonly zone?: string;
};
export type SignerWeight = 1 | 2 | 4 | 8 | 16;
export type AccountReplacement = { readonly pubkey: Pubkey; readonly token: string };
export type FromEngine =
  | FollowCareState
  | ActionWindowUpdate
  | {
      readonly t: 'wallet.state';
      readonly req: ReqId;
      readonly state: WalletState;
    }
  | ActivityOutput
  | TrendingOutput
  | {
      readonly t: 'sync.proposed';
      readonly req: ReqId;
      readonly at: number;
      readonly id: string;
    }
  | {
      readonly t: 'sync.result';
      readonly req: ReqId;
      readonly status: string;
      readonly records: readonly SyncRecord[];
    }
  | {
      readonly t: 'sync.signer';
      readonly req: ReqId;
      readonly call: string;
      readonly account: Pubkey;
      readonly operation: 'nip44.encrypt' | 'nip44.decrypt' | 'sign';
      readonly data: string;
      readonly expiresAt: Millis;
      readonly weight: SignerWeight;
    }
  | EmojiHistoryOutput
  | {
      readonly t: 'note.outbox';
      readonly account: Pubkey;
      readonly keys: readonly string[];
      readonly statuses: readonly NoteOutboxStatus[];
      readonly admission?: {
        readonly token: number;
        readonly req: ReqId;
        readonly account: Pubkey;
        readonly key: string;
        readonly id: string | null;
      };
    }
  | AvatarOutput
  | PublicCacheReconcile
  | {
      readonly t: 'cache.policy';
      readonly sub: SubId;
      readonly allow: boolean;
      readonly snapshotWindow?: { readonly maxAgeMs: Millis; readonly through?: Millis };
    }
  | { readonly t: 'storage'; readonly req: ReqId; readonly report: StorageReport }
  | ({ readonly t: 'signer.pairing' } & SignerPairing)
  | { readonly t: 'account.replacement'; readonly replacement: AccountReplacement | null }
  | ({ readonly t: 'signer.auth' } & SignerAuthorization)
  | { readonly t: 'signer.auth.clear'; readonly id: string }
  | { readonly t: 'check.state'; readonly req: ReqId; readonly state: CheckState }
  | { readonly t: 'zap.quote'; readonly req: ReqId; readonly quote: ZapQuote }
  | { readonly t: 'zap.receipts'; readonly req: ReqId; readonly page: ZapReceiptView }
  | {
      readonly t: 'article.preview';
      readonly req: ReqId;
      readonly blocks: readonly ArticleBlock[];
      readonly chars: number;
    }
  | { readonly t: 'crypt.cancel'; readonly req: ReqId }
  | ({ readonly t: 'napplet.artifact'; readonly req: ReqId } & NappletArtifact)
  | { readonly t: 'napplet.artifact.progress'; readonly req: ReqId; readonly host: string }
  | { readonly t: 'sign.cancel'; readonly req: ReqId }
  /** Hold edits until release; acknowledge prepare only after encrypted writes have committed. */
  | {
      readonly t: 'dm.flush';
      readonly req: ReqId;
      readonly account: Pubkey;
      readonly phase: 'hold' | 'prepare' | 'release';
    }
  | { readonly t: 'dm'; readonly sub: SubId; readonly snapshot: DmSnapshot }
  | {
      readonly t: 'crypt';
      readonly req: ReqId;
      readonly pubkey: Pubkey;
      readonly peer: Pubkey;
      readonly operation: 'nip44.encrypt' | 'nip44.decrypt' | 'nip04.decrypt';
      readonly data: string;
      readonly background?: boolean;
      readonly weight?: SignerWeight;
      readonly expiresAt?: Millis;
      readonly context?:
        | { readonly kind: 'private-list'; readonly sub: SubId; readonly event: string }
        | { readonly kind: 'private-list-edit'; readonly req: ReqId };
    }
  | { readonly t: 'timeline'; readonly sub: SubId; readonly timeline: Timeline }
  // engine-added 2026-11-15: 4
  | { readonly t: 'stats'; readonly req: ReqId; readonly stats: EngineStats }
  // end engine-added
  // engine-added 2026-11-15: 5
  /** First matching cached row at or before at; absent key means no cached match. */
  | {
      readonly t: 'rowAtTime';
      readonly req: ReqId;
      readonly sub: SubId;
      readonly key?: RowKey;
      readonly at?: Millis;
      readonly cached: boolean;
    }
  // end engine-added
  | { readonly t: 'heartbeat'; readonly probe?: number } // acknowledgement; transport detects worker loss
  | { readonly t: 'getPublicKey'; readonly req: ReqId; readonly expiresAt?: Millis }
  /** Transport reopens visible queries/windows and reconciles keyed notes on reconnect. */
  | { readonly t: 'reconnect' }
  | {
      readonly t: 'sound.live';
      readonly id: string;
      readonly note: boolean;
      readonly accounts: readonly Pubkey[];
    }
  | {
      readonly t: 'ready';
      readonly indirect?: boolean; // Set locally on a BroadcastChannel connection.
      readonly version: number;
      /** Which engine answers: shown in About. */
      readonly engine: string;
      /** Capability handshake only; account loading failed without an Accounts snapshot. */
      readonly accountError?: { readonly code: 'internal' };
    }
  /** The accounts on this device and the active one (absent: signed out). Sent after `ready` and on change. */
  | { readonly t: 'accounts'; readonly accounts: readonly Account[]; readonly active?: Pubkey }
  /** The whole window, top to bottom. `atTop`: nothing exists above the first row. `atBottom`: nothing below the
   * last (for a live source: nothing older is known and relays have been asked). */
  | {
      readonly t: 'rows';
      readonly sub: SubId;
      readonly rows: readonly Row[];
      readonly atTop: boolean;
      readonly atBottom: boolean;
    }
  /** Since 15. Seating and independent coverage for the requested absolute time. */
  | {
      readonly t: 'timeWindow';
      readonly sub: SubId;
      readonly at: Millis;
      readonly key?: RowKey;
      readonly newer: 'cache-only' | 'unsupported';
      readonly older: 'cache-only' | 'unsupported' | 'loading' | 'partial' | 'stalled' | 'end';
      readonly followList?:
        | { readonly state: 'unknown' }
        | { readonly state: 'latest-verified'; readonly at: Millis; readonly id: string };
    }
  /** Changes to the current window, batched (at most one message per 50–100 ms per subscription). */
  | { readonly t: 'patch'; readonly sub: SubId; readonly ops: readonly PatchOp[] }
  /** Rows exist above the window that it does not show (the window is anchored to a key). 0 clears it. */
  | { readonly t: 'fresh'; readonly sub: SubId; readonly count: number; readonly ownHead?: boolean }
  | { readonly t: 'state'; readonly sub: SubId; readonly state: SubState }
  /** Upload progress. */
  | {
      readonly t: 'progress';
      readonly req: ReqId;
      readonly sent: number;
      readonly total: number;
      readonly server?: string;
      readonly phase?: 'discovering' | 'signing' | 'uploading' | 'processing';
    }
  /** Per-relay delivery of a publish, sent as answers come in (the whole list each time). */
  | { readonly t: 'delivery'; readonly req: ReqId; readonly relays: readonly Delivery[] }
  | { readonly t: 'publish.signed'; readonly req: ReqId; readonly id: string }
  | { readonly t: 'publish.fallback'; readonly req: ReqId }
  /** The end of an action. `delivery`: the final per-relay list of a publish. `uploaded`: of an upload.
   * `id`: of a published note, or of a channel created by `channel.save`. `key`: of `account.key`. */
  | {
      readonly t: 'result';
      readonly req: ReqId;
      readonly ok: boolean;
      /** Explicit cancellation acknowledged by the engine; always accompanies ok=false. */
      readonly cancelled?: boolean;
      readonly error?: Failure;
      readonly delivery?: readonly Delivery[];
      readonly uploaded?: Uploaded;
      readonly mediaDelete?: MediaDeleteResult;
      readonly id?: string;
      /** Of `account.key`: the `nsec1…`. The interface shows it masked, never stores or logs it. */
      readonly key?: string;
      /** Explicit encrypted backup; never logged or stored by the interface. */
      readonly encryptedKey?: string;
      readonly zapIntent?: ZapIntent;
      /** Of `client.info`: the verified handler's name and its website (http or https only). */
      readonly clientInfo?: { readonly name: string; readonly website?: string };
      /** Distinct participants whose wrapper reached an inbox, including the sender. */
      readonly dmDelivery?: { readonly accepted: number; readonly total: number };
      /** Private draft answers are scoped to the requesting client and never learned as public rows. */
      readonly dmDraft?: DmDraftState;
      /** Opaque account/tab revision, including a currently absent draft. */
      readonly dmDraftRevision?: string;
    }
  /** The account signs with a browser extension (NIP-07 exists only on the main thread): sign this unsigned
   * event (JSON text) and answer with `signed`. */
  | {
      readonly t: 'sign';
      readonly req: ReqId;
      readonly pubkey: Pubkey;
      readonly event: string;
      /** Action owning the request, when the signer effect is user-initiated. */
      readonly actionReq?: ReqId;
      readonly expiresAt?: Millis;
      readonly weight?: SignerWeight;
    }
  /** Connection summary for the optional count in the top bar: of the relays the engine is trying to use
   * (`wanted`: connected, connecting or failed), how many are connected. Sent after `ready` and whenever either number changes. */
  | {
      readonly t: 'status';
      readonly connected: number;
      readonly wanted: number;
      readonly offline: boolean;
    };

/** Protocol 6: private data is separate from public rows and never learned by the profile cache. */
export type DmQuery = {
  /** Protocol 26: explicit read-only NIP-04 history, never a normal inbox or an unread watch. */
  readonly archive?: boolean;
  /** Frame watch returns unread counts and states without private message bodies. */
  readonly unreadOnly?: boolean;
  readonly account: Pubkey;
  /** The engine canonicalizes this set, adds the account and derives the conversation identity. */
  readonly participants?: readonly Pubkey[];
  readonly conversation?: string;
  readonly before?: string;
  /** Timestamp of before, for an exclusive (time, id) boundary if its body was evicted. */
  readonly beforeAt?: Millis;
  readonly limit?: number;
};
export type DmDraft = {
  readonly emoji?: readonly Emoji[];
  readonly recipients: readonly Pubkey[];
  readonly text: string;
  readonly replyTo?: string;
  readonly subject?: string;
};
export type DmMessage = {
  /** Estimated byte charge including the projected segments and reply. */
  readonly retainedBytes?: number;
  /** Inert text/link/emoji display data; media addresses remain links. */
  readonly segments?: readonly Segment[];
  readonly reply?: { readonly id: string; readonly author: Pubkey; readonly excerpt: string };
  readonly id: string;
  readonly conversation: string;
  readonly author: Pubkey;
  readonly participants: readonly Pubkey[];
  readonly at: Millis;
  readonly text: string;
  readonly replyTo: string | null;
  readonly subject: string | null;
  readonly legacy: boolean;
  readonly unread: boolean;
};
export type DmConversation = {
  /** Up to two distinct most recent authors other than the reader. */
  readonly recentAuthors?: readonly Pubkey[];
  readonly key: string;
  readonly participants: readonly Pubkey[];
  readonly last: DmMessage;
  readonly unread: number;
};
export type DmSnapshot = {
  /** Byte budget for cached private message models. */
  readonly retentionBytes?: number;
  readonly conversation?: string;
  readonly people?: readonly Author[];
  /** Only participants whose inbox absence or invalid list has been established. */
  readonly blocked?: readonly Pubkey[];
  /** All observed private unread messages, including conversations beyond the 200-row window. */
  readonly unread?: number;
  readonly account: Pubkey;
  readonly conversations: readonly DmConversation[];
  readonly messages: readonly DmMessage[];
  readonly more: boolean;
  readonly undecryptable: number;
  readonly phase: 'loading' | 'cache' | 'live' | 'failed' | 'unsupported';
  readonly error?: string;
};

/** Only encrypted Worker storage retains these private composer records across reload. */
export type DmDraftState = {
  readonly draft: DmDraft;
  readonly failed: readonly DmFailedDraft[];
};
export type DmFailedDraft = {
  readonly key: string;
  readonly draft: DmDraft;
  readonly error?: Failure;
  readonly dmDelivery?: { readonly accepted: number; readonly total: number };
  readonly id?: string;
};

/** Protocol 9 zap evidence and unpaid invoice contracts. */
export type ZapTarget =
  | { readonly k: 'event'; readonly id: string }
  | { readonly k: 'profile'; readonly pubkey: Pubkey };
/** What a receipt was for; one that names only an address (a live stream, some articles) says so. */
export type ZapReceiptTarget = ZapTarget | { readonly k: 'address'; readonly address: string };
export type ZapPhase = 'loading' | 'ready' | 'failed' | 'unsupported';
export type ZapEvidence = {
  readonly phase: ZapPhase;
  readonly unverified: number;
  /** Bounded deferred read history overflowed; ordinary notifications can still be acknowledged. */
  readonly readLimited?: boolean;
};
export type ZapFailure =
  | 'not-found'
  | 'unsupported'
  | 'rejected'
  | 'too-large'
  | 'network'
  | 'offline'
  | 'no-address'
  | 'amount-refused'
  | 'bad-invoice'
  | 'invoice-refused'
  | 'untrusted'
  | 'stale'
  | 'expired'
  | 'cancelled'
  | 'signer-missing'
  | 'signer-refused'
  | 'signer-timeout';
export type ZapQuoteInput = {
  readonly target: ZapTarget;
  readonly amountMsat?: number;
  readonly retry?: boolean;
};
export type ZapQuoteRecipient = {
  readonly pubkey: Pubkey;
  readonly phase: ZapPhase;
  readonly error: ZapFailure | null;
  readonly amountMsat: number | null;
  readonly minMsat: number | null;
  readonly maxMsat: number | null;
  readonly provider: Pubkey | null;
  readonly domain: string | null;
  readonly description: string | null;
  readonly address?: string;
  readonly hasLightning?: boolean;
  readonly commentAllowed?: number;
  readonly author?: Author;
};
export type ZapQuote = {
  readonly target: ZapTarget;
  readonly phase: ZapPhase;
  readonly error: ZapFailure | null;
  readonly recipients: readonly ZapQuoteRecipient[];
};
export type ZapInvoiceInput = {
  readonly target: ZapTarget;
  readonly amountMsat: number;
  readonly comment: string;
  /** Renew one recipient while preserving the original signed split allocation. */
  readonly recipient?: Pubkey;
};
export type ZapSuccessAction =
  | { readonly k: 'message'; readonly message: string }
  | { readonly k: 'url'; readonly description: string; readonly url: string };
export type ZapInvoice = {
  readonly state: 'unpaid';
  readonly recipient: Pubkey;
  readonly provider: Pubkey;
  readonly target: ZapTarget;
  readonly amountMsat: number;
  readonly invoice: string;
  readonly paymentHash: string;
  readonly requestId?: string;
  readonly expiresAt: Millis;
  readonly successAction: ZapSuccessAction | null;
};
/** No wallet action or relay EVENT is performed. Every split invoice succeeds or the whole result fails. */
export type ZapIntent = {
  readonly state: 'unpaid';
  readonly target: ZapTarget;
  readonly amountMsat: number;
  readonly invoices: readonly ZapInvoice[];
};
export type ZapSender =
  | { readonly k: 'public'; readonly pubkey: Pubkey }
  | { readonly k: 'anonymous' }
  | { readonly k: 'private' };
export type ZapReceipt = {
  readonly id: string;
  readonly createdAt: Millis;
  readonly target: ZapReceiptTarget;
  readonly sender: ZapSender;
  readonly recipient: Pubkey;
  readonly provider?: Pubkey;
  readonly amountMsat: string;
  /** `unverified`: the recipient's wallet server could not be asked, so nobody vouches for the zap or its amount. */
  readonly verification: 'provider-authorized' | 'unverified' | 'ecash';
  readonly recipientProfile: string;
  readonly providerEndpoint: string;
  readonly providerObservedAt: Millis;
  readonly verifiedAt: Millis;
  readonly paymentHash?: string;
  readonly requestId?: string;
  readonly comment?: string;
  readonly author?: Author;
};
export type ZapTotal = {
  /** Exact decimal millisatoshis; sats is rounded down once after the sum. */
  readonly amountMsat: string;
  readonly sats: number;
  readonly receipts: number;
  readonly unverified: number;
  readonly phase: ZapPhase;
  readonly limited: boolean;
};
/** Opaque pagination key over retained verified receipts; at is the event's Unix second. */
export type ZapReceiptCursor = { readonly at: number; readonly id: string };
export type ZapReceiptInput = {
  readonly target: ZapTarget;
  readonly before?: ZapReceiptCursor;
  readonly limit: number;
  readonly paymentHashes?: readonly string[];
};
export type ZapReceiptPage = {
  readonly target: ZapTarget;
  readonly rows: readonly ZapReceipt[];
  readonly total: ZapTotal;
  readonly cursor: ZapReceiptCursor | null;
  readonly more: boolean;
  readonly matching?: readonly ZapReceipt[];
};
export type ZapReceiptView = {
  readonly target: ZapTarget;
  readonly phase: ZapPhase;
  readonly error: ZapFailure | null;
  /** These requested relay pages only; observed is not a claim about the whole network. */
  readonly coverage: 'loading' | 'observed' | 'truncated' | 'failed';
  readonly page: ZapReceiptPage | null;
};

/** Floored milliseconds since this Worker's performance time origin, not UTC.
 * Values from different Worker lifetimes are not comparable. */
export type StorageTime = number;
export type StorageUnknown = { readonly phase: 'unsupported' | 'failed' | 'timeout' };
/** Exact row count from one readonly events transaction, including ciphertext.
 * `at` records its completion callback; live writes may continue afterward. */
export type StoredEventCount =
  | StorageUnknown
  | {
      readonly phase: 'ready';
      readonly count: number;
      readonly at: StorageTime;
    };
/** Approximate browser estimate across this origin, including other stores.
 * Neither physical disk bytes nor the size of just the event store. */
export type OriginStorage =
  | StorageUnknown
  | {
      readonly phase: 'ready';
      readonly usage: number;
      readonly quota: number;
      readonly approximate: true;
      readonly at: StorageTime;
    };
export type StorageReport = {
  readonly startedAt: StorageTime;
  readonly finishedAt: StorageTime;
  readonly memory: {
    readonly events: number;
    /** Sum of retained event string bytes; excludes allocation/serialization overhead. */
    readonly eventPayloadBytes: number;
    readonly at: StorageTime;
  };
  readonly persistedEvents: StoredEventCount;
  readonly origin: OriginStorage;
};
