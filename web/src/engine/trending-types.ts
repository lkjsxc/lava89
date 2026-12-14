// Protocol 34. A snapshot describes only verified evidence retained by this Worker.
/** The first protocol whose engine answers `trending.start`. */
export const TRENDING_SINCE = 34;
export type TrendingQuery = {
  readonly window: 'h1' | 'h6' | 'h24';
  readonly cohort: 'all' | 'follows';
  readonly mode: 'cacheOnly';
};
export type TrendingCoverage = {
  readonly configuredRelays: number;
  readonly sourceRelays: number;
  readonly cohortSize: number | null;
  readonly indexVisits: number;
  readonly scopedNotes: number;
  readonly scopedReactions: number;
  readonly scopedReposts: number;
  readonly admittedNotes: number;
  readonly admittedReactions: number;
  readonly admittedReposts: number;
  readonly noSourceEvidence: number;
  readonly unresolvedTargets: number;
  readonly oversized: number;
  readonly resourceOmitted: number;
  /** One author's notes or one actor's targets past their per-person share. */
  readonly authorCapped: number;
  readonly termPairs: number;
  readonly targetPairs: number;
};
export type TrendingScope = {
  readonly account: string;
  readonly window: TrendingQuery['window'];
  readonly sinceS: number;
  readonly untilS: number;
  readonly cohort: TrendingQuery['cohort'];
  readonly followBase: string | null;
  readonly cohortSize: number | null;
  readonly configuredReadRelays: number;
  readonly algorithmVersion: number;
};
export type TrendingTerm = {
  readonly kind: 'hashtag' | 'latin' | 'japaneseFragment';
  readonly key: string;
  readonly uniqueAuthors: number;
};
export type TrendingNote = {
  readonly id: string;
  readonly author: string;
  readonly createdAtS: number;
  readonly reactionAuthors: number;
  readonly repostAuthors: number;
  readonly engagementAuthors: number;
};
export type TrendingSnapshot = {
  readonly hashtags: readonly TrendingTerm[];
  readonly terms: readonly TrendingTerm[];
  readonly notes: readonly TrendingNote[];
};
export type TrendingOutcome =
  | { readonly kind: 'completeBounded' | 'cancelled' }
  | {
      readonly kind: 'partial';
      readonly reasons: readonly (
        | 'budget'
        | 'oversize'
        | 'concurrentChange'
        | 'invalidated'
        | 'deadline'
      )[];
    }
  | {
      readonly kind: 'failed';
      readonly code:
        | 'invalid'
        | 'busy'
        | 'accountUnavailable'
        | 'cohortUnavailable'
        | 'policyUnavailable'
        | 'restricted'
        | 'unsupported';
    };
export type TrendingUpdate = { readonly coverage: TrendingCoverage } & (
  | { readonly kind: 'started'; readonly scope: TrendingScope }
  | {
      readonly kind: 'snapshot';
      readonly phase: 'cache';
      readonly result: TrendingSnapshot;
      readonly outcome: TrendingOutcome;
    }
  | { readonly kind: 'finished'; readonly outcome: TrendingOutcome }
);
export type TrendingOutput = {
  readonly req: string;
  readonly generation: string;
  readonly accountEpoch: string;
  readonly sequence: number;
} & (
  | { readonly t: 'trending.state'; readonly asOfS: number; readonly update: TrendingUpdate }
  | { readonly t: 'trending.invalidated'; readonly reason: 'invalidated' }
);
