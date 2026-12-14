import { beforeEach, describe, expect, it } from 'vitest';
import { setLang, t } from '../src/shared/i18n.ts';
import { author, keys, resetSequence, result, setup, snapshot, text } from './trending-fixture.ts';

beforeEach(() => {
  setLang('en');
  resetSequence();
  localStorage.clear();
});

describe('Trending tab', () => {
  it('starts one cache-only watch when shown and replaces all three tables on a snapshot', () => {
    const s = setup();
    expect(s.watch).toHaveBeenCalledTimes(1);
    expect(s.watch.mock.calls[0]?.[0]).toEqual({ window: 'h6', cohort: 'all', mode: 'cacheOnly' });
    expect(text(s.el, '.trend-status')).toBe(t('trend.counting'));
    s.last()(snapshot(result('nostr', 12)));
    expect(keys(s.el, 'hashtags')).toEqual(['#nostr']);
    expect(keys(s.el, 'terms')).toEqual(['relay', 'おはよ']);
    expect(s.el.querySelectorAll('[data-trend="notes"] li')).toHaveLength(10);
    expect(s.el.querySelector('.trend-frag')?.textContent).toBe('おはよ');
    expect(text(s.el, '.trend-status')).toContain(
      '38 posts and 69 reactions or reposts from 3 of 4 relays',
    );
    expect(s.open).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'people', authors: [author] }),
      expect.anything(),
      s.el,
    );
    s.last()(snapshot(result('lava89', 1)));
    expect(keys(s.el, 'hashtags')).toEqual(['#lava89']);
    expect(s.el.querySelectorAll('[data-trend="notes"] li')).toHaveLength(1);
    s.dispose();
  });

  it('opens hashtags, terms and notes as tabs and unfolds a long table', () => {
    const s = setup();
    s.last()(snapshot(result('nostr', 12)));
    (s.el.querySelector('[data-trend="hashtags"] .trend-row') as HTMLButtonElement).click();
    expect(s.openTab).toHaveBeenLastCalledWith(
      'hashtag',
      { tag: 'nostr', title: '#nostr' },
      expect.anything(),
    );
    (s.el.querySelector('[data-trend="terms"] .trend-row') as HTMLButtonElement).click();
    expect(s.openTab).toHaveBeenLastCalledWith(
      'search',
      { text: 'relay', title: 'relay' },
      expect.anything(),
    );
    (s.el.querySelector('[data-trend="notes"] .trend-row') as HTMLButtonElement).click();
    expect(s.openTab.mock.lastCall?.[0]).toBe('thread');
    (s.el.querySelector('[data-trend-more="notes"]') as HTMLButtonElement).click();
    expect(s.el.querySelectorAll('[data-trend="notes"] li')).toHaveLength(12);
    expect(document.activeElement?.getAttribute('data-trend-more')).toBe('notes');
    s.dispose();
  });

  it('keeps the keyboard on a note row when its author arrives', () => {
    const s = setup();
    const bob = 'd'.repeat(64);
    s.last()(snapshot(result('nostr', 3, bob)));
    const rows = () => [...s.el.querySelectorAll<HTMLElement>('[data-trend="notes"] .trend-row')];
    rows()[1]?.focus();
    const handlers = s.open.mock.calls[0]?.[1] as unknown as { rows(rows: unknown[]): void };
    const face = { pubkey: bob, npub: 'npub1bob', name: 'Bob', profileId: 'p1' };
    handlers.rows([{ kind: 'person', key: bob, author: face }]);
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows()[1]?.textContent).toContain('Bob');
    s.dispose();
  });

  it('closes the watch on hide, a new choice and unmount, clearing what it held', () => {
    const s = setup();
    s.last()(snapshot(result('nostr')));
    s.visible.set(false);
    expect(s.closes[0]).toHaveBeenCalledTimes(1);
    expect(s.peopleClose).toHaveBeenCalled();
    expect(s.el.querySelector('.trend-body section')).toBeNull();
    s.visible.set(true);
    expect(s.watch).toHaveBeenCalledTimes(2);
    (s.el.querySelector('[data-window="h1"]') as HTMLButtonElement).click();
    expect(s.closes[1]).toHaveBeenCalledTimes(1);
    expect(s.watch.mock.lastCall?.[0]).toEqual({ window: 'h1', cohort: 'all', mode: 'cacheOnly' });
    (s.el.querySelector('[data-section="follows"]') as HTMLButtonElement).click();
    expect(s.watch.mock.lastCall?.[0]).toEqual({
      window: 'h1',
      cohort: 'follows',
      mode: 'cacheOnly',
    });
    s.dispose();
    expect(s.closes[3]).toHaveBeenCalledTimes(1);
    expect(s.watch).toHaveBeenCalledTimes(4);
  });

  it('ignores a superseded listener and restarts for another account', () => {
    const s = setup();
    const first = s.last();
    s.switchTo('c'.repeat(64));
    expect(s.closes[0]).toHaveBeenCalled();
    expect(s.watch).toHaveBeenCalledTimes(2);
    first(snapshot(result('old')));
    expect(s.el.querySelector('.trend-body section')).toBeNull();
    s.switchTo('');
    expect(text(s.el, '.trend-status')).toBe(t('trend.out'));
    expect(s.watch).toHaveBeenCalledTimes(2);
    s.dispose();
  });

  it('waits for a committed account and never starts signed out', () => {
    const out = setup({ signedIn: false });
    expect(out.watch).not.toHaveBeenCalled();
    expect(text(out.el, '.trend-action')).toBe(t('trend.signIn'));
    out.dispose();
    const s = setup({ loading: true });
    expect(s.watch).not.toHaveBeenCalled();
    s.accountState.set({ phase: 'ready' });
    expect(s.watch).toHaveBeenCalledTimes(1);
    s.dispose();
    const hidden = setup({ visible: false });
    expect(hidden.watch).not.toHaveBeenCalled();
    hidden.dispose();
  });
});
