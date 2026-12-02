import type {
  ActRef,
  Author,
  EventContextLink,
  Millis,
  NoteRow,
  NotificationRow,
  Pubkey,
  ReqId,
} from './protocol.ts';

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
      readonly kind: 'following';
      readonly eventContext?: readonly EventContextLink[];
      readonly eventContextRoot?: string;
      readonly account: Pubkey;
    }
) & {
  readonly offset?: number;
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
  readonly emoji?: NotificationRow['emoji'];
};
export type ActivityOutput = {
  readonly t: 'activity';
  readonly req: ReqId;
  readonly rows: readonly (ReactorRow | ReposterRow | FollowingActivityRow)[];
  readonly next: number | null;
  readonly pending: boolean;
};
