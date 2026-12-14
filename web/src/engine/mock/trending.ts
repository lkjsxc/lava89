// The mock's Trending answer (protocol 33), the test double for the tab's states: started, one snapshot and finished,
// shaped like the Worker's. Notes are the world's own (their authors and threads open); terms are fixed fixtures.
// Variants are chosen by the query so screenshots reach each state: 1h is partly counted, Follows over 1h is empty.
import type {
  ToEngine,
  TrendingCoverage,
  TrendingNote,
  TrendingOutcome,
  TrendingQuery,
  TrendingSnapshot,
  TrendingTerm,
  TrendingUpdate,
} from '../protocol.ts';
import type { Core } from './engine.ts';

const HASHTAGS: readonly [string, number][] = [
  ['nostr', 41],
  ['今日の一枚', 23],
  ['foodstr', 19],
  ['photography', 17],
  ['ラーメン', 14],
  ['asknostr', 12],
  ['猫', 11],
  ['coffee', 9],
  ['devstr', 8],
  ['music', 7],
  ['雪', 6],
  ['zap', 5],
  ['bitcoin', 4],
  ['夕焼け', 3],
];
const TERMS: readonly [TrendingTerm['kind'], string, number][] = [
  ['japaneseFragment', 'おはよ', 38],
  ['latin', 'relay', 21],
  ['japaneseFragment', '寒い', 18],
  ['latin', 'coffee', 15],
  ['japaneseFragment', 'ラーメ', 13],
  ['latin', 'release', 11],
  ['japaneseFragment', '今日', 10],
  ['latin', 'morning', 9],
  ['japaneseFragment', 'ノスト', 8],
  ['latin', 'rust', 6],
  ['japaneseFragment', '初雪', 5],
  ['latin', 'snow', 4],
];

function coverage(q: TrendingQuery, notes: number): TrendingCoverage {
  return {
    configuredRelays: 6,
    sourceRelays: notes ? 5 : 0,
    cohortSize: q.cohort === 'follows' ? 128 : null,
    indexVisits: notes * 4,
    scopedNotes: notes + 9,
    scopedReactions: notes * 3,
    scopedReposts: Math.round(notes / 3),
    admittedNotes: notes,
    admittedReactions: Math.round(notes * 2.6),
    admittedReposts: Math.round(notes / 4),
    noSourceEvidence: notes ? 7 : 0,
    unresolvedTargets: notes ? 23 : 0,
    oversized: q.window === 'h1' ? 2 : 0,
    resourceOmitted: 0,
    authorCapped: notes ? 4 : 0,
    termPairs: notes * 3,
    targetPairs: notes * 2,
  };
}

function snapshot(core: Core, q: TrendingQuery): TrendingSnapshot {
  const share = (q.cohort === 'follows' ? 0.4 : 1) * (q.window === 'h24' ? 1.6 : 1);
  const scaled = (n: number): number => Math.max(2, Math.round(n * share));
  const notes: TrendingNote[] = core.world.notes
    .filter((n) => !n.eventKind || n.eventKind === 1)
    .map((n) => {
      const reactionAuthors = [...n.reactions.values()].reduce((sum, r) => sum + r.count, 0);
      const repostAuthors = n.reposts.length;
      return {
        id: n.id,
        author: n.by.author.pubkey,
        createdAtS: Math.floor(n.at / 1000),
        reactionAuthors,
        repostAuthors,
        engagementAuthors: reactionAuthors + repostAuthors,
      };
    })
    .filter((n) => n.engagementAuthors > 0)
    .sort((a, b) => b.reactionAuthors - a.reactionAuthors || b.repostAuthors - a.repostAuthors)
    .slice(0, q.cohort === 'follows' ? 6 : 14);
  return {
    hashtags: HASHTAGS.map(([key, n]) => ({
      kind: 'hashtag' as const,
      key,
      uniqueAuthors: scaled(n),
    })),
    terms: TERMS.map(([kind, key, n]) => ({ kind, key, uniqueAuthors: scaled(n) })),
    notes,
  };
}

export function createTrendingMock(core: Core) {
  let current: string | undefined;
  const token = (req: string, sequence: number) => ({
    req,
    generation: '1',
    accountEpoch: '1',
    sequence,
  });
  const send = (req: string, sequence: number, update: TrendingUpdate): void => {
    if (current !== req) return;
    core.post({
      ...token(req, sequence),
      t: 'trending.state',
      asOfS: Math.floor(core.now() / 1000),
      update,
    });
  };
  return {
    handle(msg: ToEngine): boolean {
      if (msg.t === 'trending.cancel') {
        if (current === msg.req) current = undefined;
        return true;
      }
      if (msg.t !== 'trending.start') return false;
      const { req, query } = msg;
      current = req;
      const empty = query.cohort === 'follows' && query.window === 'h1';
      if (!core.me()) {
        const failed: TrendingOutcome = { kind: 'failed', code: 'accountUnavailable' };
        send(req, 3, { kind: 'finished', coverage: coverage(query, 0), outcome: failed });
        current = undefined;
        return true;
      }
      const result: TrendingSnapshot = empty
        ? { hashtags: [], terms: [], notes: [] }
        : snapshot(core, query);
      const count = empty ? 0 : query.cohort === 'follows' ? 96 : 412;
      const outcome: TrendingOutcome =
        query.window === 'h1' && !empty
          ? { kind: 'partial', reasons: ['deadline', 'oversize'] }
          : { kind: 'completeBounded' };
      const scope = {
        account: core.me(),
        window: query.window,
        sinceS: Math.floor(core.now() / 1000) - { h1: 1, h6: 6, h24: 24 }[query.window] * 3600,
        untilS: Math.floor(core.now() / 1000),
        cohort: query.cohort,
        followBase: null,
        cohortSize: null,
        configuredReadRelays: 6,
        algorithmVersion: 1,
      };
      core.later(30, () => send(req, 1, { kind: 'started', coverage: coverage(query, 0), scope }));
      core.later(260, () =>
        send(req, 2, {
          kind: 'snapshot',
          phase: 'cache',
          result,
          outcome,
          coverage: coverage(query, count),
        }),
      );
      core.later(280, () =>
        send(req, 3, { kind: 'finished', outcome, coverage: coverage(query, count) }),
      );
      return true;
    },
  };
}
