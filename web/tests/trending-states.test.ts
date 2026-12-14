import { beforeEach, describe, expect, it } from 'vitest';
import type { TrendingOutput, TrendingSnapshot } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { nextPhase, type Phase } from '../src/views/trending-model.ts';
import {
  coverage,
  finished,
  resetSequence,
  result,
  setup,
  snapshot,
  state,
  text,
} from './trending-fixture.ts';

beforeEach(() => {
  setLang('en');
  resetSequence();
  localStorage.clear();
});

describe('Trending phases', () => {
  it('keeps ranks only from a snapshot and drops them on loss or invalidation', () => {
    const idle: Phase = { kind: 'counting' };
    const shown = nextPhase(idle, snapshot(result('nostr')));
    expect(shown.kind).toBe('shown');
    const done = nextPhase(
      shown,
      finished({ kind: 'completeBounded' }, coverage({ cohortSize: 7 })),
    );
    expect(done.kind === 'shown' && done.coverage.cohortSize).toBe(7);
    expect(nextPhase(done, undefined)).toEqual({ kind: 'lost' });
    expect(
      nextPhase(done, {
        ...state({ kind: 'started', coverage: coverage(), scope: {} as never }),
        t: 'trending.invalidated',
        reason: 'invalidated',
      } as TrendingOutput),
    ).toEqual({ kind: 'stale' });
    expect(nextPhase(idle, finished({ kind: 'partial', reasons: ['deadline'] }))).toEqual({
      kind: 'stopped',
      reasons: ['deadline'],
    });
    expect(nextPhase(idle, finished({ kind: 'cancelled' }))).toEqual({ kind: 'cancelled' });
    expect(nextPhase(shown, finished({ kind: 'failed', code: 'busy' }))).toEqual({
      kind: 'failed',
      code: 'busy',
    });
  });
});

describe('Trending tab states', () => {
  it('says why when ranks are withdrawn, lost, partial or empty', () => {
    const s = setup();
    s.last()(snapshot(result('nostr')));
    s.last()({
      t: 'trending.invalidated',
      reason: 'invalidated',
      req: 'trending-1',
      generation: '1',
      accountEpoch: '1',
      sequence: 4,
    });
    expect(s.el.querySelector('.trend-body section')).toBeNull();
    expect(text(s.el, '.trend-status')).toBe(t('trend.stale'));
    (s.el.querySelector('.trend-again') as HTMLButtonElement).click();
    s.last()(undefined);
    expect(text(s.el, '.trend-status')).toBe(t('trend.lost'));
    (s.el.querySelector('.trend-again') as HTMLButtonElement).click();
    s.last()(
      snapshot(
        result('nostr'),
        { kind: 'partial', reasons: ['budget', 'concurrentChange'] },
        coverage({ unresolvedTargets: 3 }),
      ),
    );
    expect(text(s.el, '.trend-partial')).toBe(
      'Partly counted: the counting limit was reached, posts arrived while counting.',
    );
    expect(text(s.el, '.trend-missed')).toBe('Not counted: 3 reactions to posts not kept here');
    (s.el.querySelector('.trend-again') as HTMLButtonElement).click();
    const empty: TrendingSnapshot = { hashtags: [], terms: [], notes: [] };
    s.last()(
      snapshot(
        empty,
        { kind: 'completeBounded' },
        coverage({ admittedNotes: 0, sourceRelays: 0, cohortSize: 12 }),
      ),
    );
    expect(text(s.el, '.trend-status')).toBe(t('trend.empty', { span: '6 hours' }));
    expect(text(s.el, '.trend-missed')).toContain('12 follows');
    expect(s.el.querySelector('.trend-body section')).toBeNull();
    s.dispose();
  });

  it('names every failure in words and offers the relay list when there is none', () => {
    const codes = [
      'accountUnavailable',
      'cohortUnavailable',
      'policyUnavailable',
      'busy',
      'restricted',
      'unsupported',
      'invalid',
    ] as const;
    const s = setup();
    for (const code of codes) {
      (s.el.querySelector('.trend-again') as HTMLButtonElement).click();
      s.last()(finished({ kind: 'failed', code }));
      expect(text(s.el, '.trend-status')).toBe(t(`trend.failed.${code}`));
      expect(s.el.querySelector('.trend-body section')).toBeNull();
    }
    (s.el.querySelector('.trend-again') as HTMLButtonElement).click();
    s.last()(finished({ kind: 'failed', code: 'accountUnavailable' }));
    (s.el.querySelector('.trend-action button') as HTMLButtonElement).click();
    expect(s.openTab).toHaveBeenLastCalledWith('settings', { at: 'set.relayList' });
    s.dispose();
  });
});
