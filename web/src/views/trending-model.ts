// What the Trending tab holds between engine messages (docs/design.md#trending-tab), and the faces of the listed
// notes' authors. Kept apart from the drawing so the lifecycle can be tested on its own.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type {
  Author,
  Row,
  TrendingCoverage,
  TrendingOutcome,
  TrendingOutput,
  TrendingSnapshot,
} from '../engine/protocol.ts';
import type { Key } from '../shared/i18n.ts';
import { knownPerson, learnPerson } from '../shared/people.ts';
import type { ViewEnv } from './registry.ts';
import type { Reason } from './trending-parts.ts';

type Failed = Extract<TrendingOutcome, { kind: 'failed' }>['code'];
/** What the tab shows. Only `shown` holds ranks; every other phase holds none. */
export type Phase =
  | { kind: 'idle' | 'out' | 'counting' | 'lost' | 'stale' | 'cancelled' }
  | { kind: 'failed'; code: Failed }
  | { kind: 'stopped'; reasons: readonly Reason[] }
  | {
      kind: 'shown';
      result: TrendingSnapshot;
      outcome: TrendingOutcome;
      coverage: TrendingCoverage;
      asOfS: number;
    };

/** The next phase for one listener message; `undefined` (local loss) and invalidation drop every rank. */
export function nextPhase(now: Phase, m: TrendingOutput | undefined): Phase {
  if (m === undefined) return { kind: 'lost' };
  if (m.t === 'trending.invalidated') return { kind: 'stale' };
  const u = m.update;
  if (u.kind === 'started') return { kind: 'counting' };
  if (u.kind === 'snapshot')
    return {
      kind: 'shown',
      result: u.result,
      outcome: u.outcome,
      coverage: u.coverage,
      asOfS: m.asOfS,
    };
  if (u.outcome.kind === 'failed') return { kind: 'failed', code: u.outcome.code };
  if (now.kind === 'shown') return { ...now, outcome: u.outcome, coverage: u.coverage };
  // A finish without a snapshot supplies no ranks.
  if (u.outcome.kind === 'partial') return { kind: 'stopped', reasons: u.outcome.reasons };
  return { kind: u.outcome.kind === 'cancelled' ? 'cancelled' : 'lost' };
}

export const LINE: Partial<Record<Phase['kind'], Key>> = {
  out: 'trend.out',
  counting: 'trend.counting',
  lost: 'trend.lost',
  stale: 'trend.stale',
  cancelled: 'trend.cancelled',
};

/** Faces and names for the authors of the listed notes: the people the tab already knows, then one bounded `people`
 * request (at most 32, the engine's table size) for the rest, closed with the snapshot. */
export function createAuthors(env: ViewEnv, owner: HTMLElement, changed: () => void) {
  let sub: Subscription | undefined;
  let asked = '';
  const close = (): void => {
    sub?.close();
    sub = undefined;
    asked = '';
  };
  return {
    of: (pubkey: string): Author => knownPerson(pubkey) ?? { pubkey, npub: '', name: '' },
    want(pubkeys: readonly string[]): void {
      const authors = [...new Set(pubkeys)].filter((k) => !knownPerson(k)?.profileId).slice(0, 32);
      const key = authors.join();
      if (key === asked) return;
      close();
      asked = key;
      if (!authors.length) return;
      let batch: readonly Row[] = [];
      const update = (rows: readonly Row[]): void => {
        batch = rows;
        for (const row of rows) if (row.kind === 'person') learnPerson(row.author);
        changed();
      };
      sub = env.engine.open(
        { source: 'people', authors },
        { rows: update, patch: (ops) => update(applyOps(batch, ops)) },
        owner,
      );
      sub.window('top', 0, authors.length);
      sub.visible(true);
    },
    close,
  };
}
