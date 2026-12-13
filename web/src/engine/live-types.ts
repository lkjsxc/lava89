// NIP-53 live activities (since protocol 33): the `live` directory and the `stream` source.
import type { Author, Millis, RowKey, Segment } from './protocol.ts';

/** One kind 30311 activity as the engine judged it. `status` is what the event says; `state` is where the engine
 * files it: 'live' only when the event says live and its newest revision or chat message is under an hour old (the
 * NIP-53 suggestion), 'quiet' when it says live or planned but nothing happened for over an hour, 'planned' until an
 * hour past its start. A missing or unknown status is never 'live'. */
export type LiveRow = {
  readonly kind: 'live';
  readonly key: RowKey;
  /** `30311:<pubkey>:<d>`: the `id` of a `stream` query and the `live` field of a chat draft. */
  readonly address: string;
  /** `naddr1…` with relay hints, for copying. */
  readonly naddr: string;
  readonly title: string;
  readonly summary?: string;
  /** Preview image (https only). */
  readonly image?: string;
  /** First `streaming` URL (https only), often an HLS playlist. */
  readonly streaming?: string;
  /** Recording of a finished activity (https only). */
  readonly recording?: string;
  readonly status: 'planned' | 'live' | 'ended' | 'unknown';
  readonly state: 'live' | 'planned' | 'quiet' | 'ended';
  readonly starts?: Millis;
  readonly ends?: Millis;
  /** The newer of the revision's time and its newest chat message the engine holds. */
  readonly updatedAt: Millis;
  /** Newest chat message the engine holds, muted senders included (it still shows the stream is going). */
  readonly chatAt?: Millis;
  /** `current_participants` as the publisher states it. */
  readonly viewers?: number;
  /** The participant marked Host, else the event's author. */
  readonly host: Author;
  /** Up to six other participants (`p` tags), in tag order. */
  readonly people: readonly Author[];
  /** Lowercase `t` tags, at most eight. */
  readonly topics: readonly string[];
  /** The reader published it or hosts it. */
  readonly own: boolean;
};

/** One kind 1311 chat message in a `stream` query, newest first, without muted senders or deleted messages. */
export type LiveChatRow = {
  readonly kind: 'live-chat';
  readonly key: RowKey;
  readonly id: string;
  readonly at: Millis;
  readonly author: Author;
  readonly segments: readonly Segment[];
  readonly own: boolean;
};
