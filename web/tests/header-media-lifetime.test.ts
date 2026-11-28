import { afterEach, expect, it } from 'vitest';
import type { ProfileRow } from '../src/engine/protocol.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { OTHER, row, setup } from './profile-edit-fixture.ts';

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  localStorage.clear();
});

function profile(banner: string) {
  const { env } = setup();
  const list = document.createElement('div');
  document.body.append(list);
  const drawn = createRowList(list, env, false);
  disposers.push(() => drawn.dispose());
  const model = row(OTHER, {
    author: { pubkey: OTHER, npub: '', name: 'Banner owner' },
    banner,
  });
  drawn.draw([model]);
  const image = (): HTMLImageElement => list.querySelector('.banner img')!;
  const redraw = (extra: Partial<ProfileRow>): void => drawn.draw([{ ...model, ...extra }]);
  return { list, drawn, image, redraw };
}

it.each(['replace', 'prune', 'dispose'] as const)(
  'releases a stalled banner when its header is retired by %s',
  (retire) => {
    const view = profile(`https://images.test/banner-${retire}.png`);
    const old = view.image();
    const banner = old.parentElement!;
    expect(old.hasAttribute('src')).toBe(true);
    if (retire === 'replace') view.redraw({ banner: 'https://images.test/replacement.png' });
    else if (retire === 'prune') view.drawn.draw([]);
    else {
      view.list.remove(); // The WM hides the profile before eventually closing it.
      view.drawn.dispose();
    }
    expect(old.hasAttribute('src')).toBe(false);
    expect(old.parentElement).toBeNull();
    old.dispatchEvent(new Event('load'));
    old.dispatchEvent(new Event('error'));
    expect(banner.querySelector('.header-media')).toBeNull();
    if (retire === 'replace')
      expect(view.image().getAttribute('src')).toBe('https://images.test/replacement.png');
  },
);

it('withdraws replaced and disposed shared-banner waiters while preserving the live header', () => {
  const url = 'https://images.test/banner-repeated-shared.png';
  const live = profile(url);
  const churn = profile(url);
  const retired: HTMLImageElement[] = [];
  for (let notes = 1; notes <= 6; notes++) {
    const old = churn.image();
    expect(old.hasAttribute('src')).toBe(false);
    retired.push(old);
    churn.redraw({ notes });
  }
  retired.push(churn.image());
  churn.drawn.dispose();
  churn.drawn.dispose();
  const primary = live.image();
  expect(primary.getAttribute('src')).toBe(url);
  primary.dispatchEvent(new Event('load'));
  expect(live.list.querySelector('.banner .header-media')?.getAttribute('href')).toBe(url);
  for (const old of retired) {
    // A closed waiter must not start a new native request when the shared attempt settles.
    expect(old.hasAttribute('src')).toBe(false);
    old.dispatchEvent(new Event('load'));
    expect(old.closest('.header-media')).toBeNull();
  }
});

it('preserves an in-flight banner across a same-URL header redraw', () => {
  const url = 'https://images.test/banner-same-header-redraw.png';
  const view = profile(url);
  const primary = view.image();
  view.redraw({ notes: 7 });
  const replacement = view.image();
  expect(replacement).not.toBe(primary);
  expect(primary.getAttribute('src')).toBe(url);
  expect(replacement.hasAttribute('src')).toBe(false);
  primary.dispatchEvent(new Event('load'));
  expect(primary.hasAttribute('src')).toBe(false);
  expect(primary.closest('.header-media')).toBeNull();
  expect(replacement.getAttribute('src')).toBe(url);
  replacement.dispatchEvent(new Event('load'));
  expect(view.list.querySelector('.banner .header-media')?.getAttribute('href')).toBe(url);
});

it('keeps a pending same-URL peer usable when the original banner header closes', () => {
  const url = 'https://images.test/banner-origin-closes.png';
  const original = profile(url);
  const peer = profile(url);
  const primary = original.image();
  const remaining = peer.image();
  expect(remaining.hasAttribute('src')).toBe(false);
  original.list.remove();
  original.drawn.dispose();
  expect(primary.parentElement).toBeNull();
  expect(primary.getAttribute('src')).toBe(url);
  primary.dispatchEvent(new Event('load'));
  expect(primary.hasAttribute('src')).toBe(false);
  expect(original.list.querySelector('.header-media')).toBeNull();
  expect(remaining.getAttribute('src')).toBe(url);
  remaining.dispatchEvent(new Event('load'));
  expect(peer.list.querySelector('.banner .header-media')?.getAttribute('href')).toBe(url);
  peer.drawn.dispose();
  expect(remaining.hasAttribute('src')).toBe(false);
});
