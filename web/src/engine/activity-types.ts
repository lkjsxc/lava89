import type { NappletPick } from './napplet-picks-types.ts';
import type {
  ActRef,
  Anchor,
  Author,
  EventContextLink,
  Millis,
  NoteRow,
  NotificationRow,
  Pubkey,
  ReqId,
  Timeline,
} from './protocol.ts';

/** Group position: newest timestamp first, ascending target id for a tie. */
export type ActivityCursor = { readonly at: Millis; readonly key: string };
export type ActivityKnown = {
  readonly key: string;
  readonly at: Millis;
  readonly others: number;
  readonly actors: readonly Pubkey[];
};
export type ActivityWindowRequest = {
  readonly anchor: Anchor;
  readonly before: number;
  readonly after: number;
  readonly headThrough?: string;
};
export type ActivityWindowResult = {
  readonly atTop: boolean;
  readonly cachedEnd: boolean;
  readonly above: number;
  readonly timeline: Timeline;
};
export type ActivityQuery = (
  | {
      readonly kind: 'reactors';
      readonly id: string;
      readonly account?: Pubkey;
    }
  | {
      readonly kind: 'reposters';
      readonly id: string;
      readonly account?: Pubkey;
    }
  | {
      readonly kind: 'napplet-picks';
      readonly account: Pubkey;
    }
  | {
      readonly kind: 'article-picks';
      readonly account: Pubkey;
    }
  | {
      readonly kind: 'following';
      readonly account: Pubkey;
    }
) & {
  readonly offset?: number;
  readonly cursor?: ActivityCursor;
  readonly window?: ActivityWindowRequest;
  readonly known?: readonly ActivityKnown[];
  readonly limit?: number;
  /** Cache-only by default; true requests a finite refresh. */
  readonly fetch?: boolean;
};
export type ReactorRow = {
  readonly kind: 'reactors';
  readonly key: string;
  readonly emoji: NonNullable<NotificationRow['emoji']>;
  readonly actors: readonly {
    readonly author: Author;
    readonly content: string;
    readonly at: Millis;
    readonly count: number;
    readonly act?: ActRef;
  }[];
};
/** Newest retained repost per distinct author. */
export type ReposterRow = {
  readonly kind: 'reposters';
  readonly key: string;
  readonly author: Author;
  readonly at: Millis;
  readonly act: ActRef;
};
export type FollowingActivityRow = {
  readonly kind: 'following';
  readonly eventContext?: readonly EventContextLink[];
  readonly eventContextRoot?: string;
  readonly key: string;
  readonly id: string;
  readonly actor: Author;
  readonly actors?: readonly Author[];
  readonly acts?: readonly (ActRef | null)[];
  readonly type: 'reaction' | 'repost' | 'zap' | 'reply' | 'quote';
  readonly others: number;
  readonly at: Millis;
  readonly note?: NoteRow;
  /** Reply and quote rows: the newest followed person's own post, when verified and visible (2026-12-14). */
  readonly source?: NoteRow;
  readonly emoji?: NotificationRow['emoji'];
};
export type ActivityOutput = {
  readonly t: 'activity';
  readonly req: ReqId;
  readonly rows: readonly (
    | ReactorRow
    | ReposterRow
    | FollowingActivityRow
    | NappletPick
    | NoteRow
  )[];
  readonly next: number | null;
  readonly pending: boolean;
  readonly cursor?: ActivityCursor;
  readonly updates?: readonly FollowingActivityRow[];
  readonly window?: ActivityWindowResult;
  readonly failed?: boolean;
};
