// Napplet Home: one person's napplets are the same view with an author, and the New tab hints state what is there.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountNappletHome } from '../src/napplets/napplet-home.ts';
import { setLang } from '../src/shared/i18n.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

const AUTHOR = 'a'.repeat(64);

beforeEach(() => {
  localStorage.clear();
  setLang('en');
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

it('reads one person with a single-author selector when an author is set', () => {
  const x = vaultEnv({ signer: 'local' });
  const close = vi.fn();
  const open = vi.fn<typeof x.env.engine.open>().mockReturnValue({
    id: 'x',
    near() {},
    window() {},
    visible() {},
    close,
  });
  x.env.engine.open = open;
  saveViewState(x.env.instance, { author: AUTHOR });
  const dispose = mountNappletHome(x.el, x.env);
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]?.[0].applet?.filter).toMatchObject({ authors: [AUTHOR], limit: 64 });
  expect(open.mock.calls[0]?.[2]).toBe(x.el);
  // The chosen person is a chip even before any napplet of theirs is known.
  expect(x.el.querySelector('.npeople .pkind.on')).not.toBeNull();
  x.visible.set(false);
  expect(close).toHaveBeenCalledOnce();
  x.visible.set(true);
  expect(open).toHaveBeenCalledTimes(2);
  dispose();
  expect(close).toHaveBeenCalledTimes(2);
});

it('does not read per person when no author is set', () => {
  const x = vaultEnv({ signer: 'local' });
  const open = vi.fn(() => ({ id: 'x', near() {}, window() {}, visible() {}, close() {} }));
  x.env.engine.open = open as never;
  const dispose = mountNappletHome(x.el, x.env);
  expect(open).not.toHaveBeenCalled();
  expect(x.el.querySelector('.npeople')?.hasAttribute('hidden')).toBe(true);
  dispose();
});

it('debounces discovery and includes the reader with an empty follow list', async () => {
  vi.useFakeTimers();
  const x = vaultEnv({ signer: 'local' }, 24);
  const open = vi.fn<typeof x.env.engine.open>().mockReturnValue({
    id: 'x',
    near() {},
    window() {},
    visible() {},
    close() {},
  });
  x.env.engine.open = open;
  const dispose = mountNappletHome(x.el, x.env);
  open.mock.calls[0]?.[1].rows([], true, true);
  await vi.advanceTimersByTimeAsync(199);
  expect(open).toHaveBeenCalledOnce();

  x.visible.set(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(open).toHaveBeenCalledOnce();
  x.visible.set(true);
  open.mock.calls[1]?.[1].rows([], true, true);
  await vi.advanceTimersByTimeAsync(200);
  expect(open).toHaveBeenCalledTimes(3);
  expect(open.mock.calls[2]?.[0].applet?.filter).toMatchObject({
    authors: [x.env.engine.me()],
    limit: 64,
  });
  dispose();
});

it('states what is there in each New tab hint, with no tagline', () => {
  for (const strings of [en, ja] as Record<string, string>[]) {
    expect(strings['view.emojis.hint']).not.toMatch(/Discover|探す・集める/);
    expect(strings['napplets.theirs']).toBeTruthy();
    expect(strings['napplets.everyone']).toBeTruthy();
  }
});
