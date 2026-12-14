// Shared fixture for the Trending tab tests: engine messages and a mounted tab over a fake engine.
import { vi } from 'vitest';
import type {
  TrendingCoverage,
  TrendingOutcome,
  TrendingOutput,
  TrendingQuery,
  TrendingSnapshot,
  TrendingUpdate,
} from '../src/engine/protocol.ts';
import { TRENDING_SINCE } from '../src/engine/trending-types.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountTrending } from '../src/views/trending.ts';

export const me = 'a'.repeat(64);
export const author = 'b'.repeat(64);
export const coverage = (over: Partial<TrendingCoverage> = {}): TrendingCoverage => ({
  configuredRelays: 4,
  sourceRelays: 3,
  cohortSize: null,
  indexVisits: 90,
  scopedNotes: 40,
  scopedReactions: 70,
  scopedReposts: 9,
  admittedNotes: 38,
  admittedReactions: 61,
  admittedReposts: 8,
  noSourceEvidence: 0,
  unresolvedTargets: 0,
  oversized: 0,
  resourceOmitted: 0,
  authorCapped: 0,
  termPairs: 50,
  targetPairs: 30,
  ...over,
});
export const result = (tag: string, notes = 1, by = author): TrendingSnapshot => ({
  hashtags: [{ kind: 'hashtag', key: tag, uniqueAuthors: 5 }],
  terms: [
    { kind: 'latin', key: 'relay', uniqueAuthors: 4 },
    { kind: 'japaneseFragment', key: 'おはよ', uniqueAuthors: 3 },
  ],
  notes: Array.from({ length: notes }, (_, i) => ({
    id: String(i).padStart(64, 'e'),
    author: by,
    createdAtS: 1_794_000_000,
    reactionAuthors: 9 - i,
    repostAuthors: 2,
    engagementAuthors: 10,
  })),
});
let sequence = 0;
export const state = (update: TrendingUpdate): TrendingOutput => ({
  t: 'trending.state',
  req: 'trending-1',
  generation: '1',
  accountEpoch: '1',
  sequence: ++sequence,
  asOfS: 1_794_000_100,
  update,
});
export const snapshot = (
  r: TrendingSnapshot,
  outcome: TrendingOutcome = { kind: 'completeBounded' },
  c = coverage(),
) => state({ kind: 'snapshot', phase: 'cache', result: r, outcome, coverage: c });
export const finished = (outcome: TrendingOutcome, c = coverage()) =>
  state({ kind: 'finished', outcome, coverage: c });

export function setup(options: { signedIn?: boolean; loading?: boolean; visible?: boolean } = {}) {
  let active = options.signedIn === false ? '' : me;
  const listeners: ((m: TrendingOutput | undefined) => void)[] = [];
  const closes: ReturnType<typeof vi.fn>[] = [];
  const watch = vi.fn((_q: TrendingQuery, listen: (m: TrendingOutput | undefined) => void) => {
    listeners.push(listen);
    const close = vi.fn();
    closes.push(close);
    return close;
  });
  const peopleClose = vi.fn();
  const open = vi.fn((..._args: unknown[]) => ({
    window: vi.fn(),
    visible: vi.fn(),
    close: peopleClose,
  }));
  const accounts = createSignal<{ accounts: never[]; active?: string }>({ accounts: [], active });
  const accountState = createSignal<{ phase: 'loading' | 'ready' }>({
    phase: options.loading ? 'loading' : 'ready',
  });
  const visible = createSignal(options.visible !== false);
  const openTab = vi.fn();
  const env = {
    instance: `trending-test-${Math.random()}`,
    layer: document.createElement('div'),
    settings: createSettings(),
    visible,
    open: openTab,
    menu: vi.fn(),
    engine: {
      me: () => active,
      accounts,
      accountState,
      info: createSignal({ engine: 'mock', version: TRENDING_SINCE }),
      trending: { watch },
      open,
    },
  } as unknown as ViewEnv;
  const el = document.createElement('div');
  document.body.append(el);
  const dispose = mountTrending(el, env);
  const last = () => listeners[listeners.length - 1] as (m: TrendingOutput | undefined) => void;
  const switchTo = (next: string) => {
    active = next;
    accounts.set({ accounts: [], active: next || undefined });
  };
  return {
    el,
    watch,
    closes,
    last,
    open,
    openTab,
    peopleClose,
    visible,
    accountState,
    switchTo,
    dispose,
  };
}
export const text = (el: HTMLElement, sel: string) => el.querySelector(sel)?.textContent ?? '';
export const keys = (el: HTMLElement, section: string) =>
  [...el.querySelectorAll(`[data-trend="${section}"] .trend-key`)].map((k) => k.textContent);

export const resetSequence = (): void => void (sequence = 0);
