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
  document.body.replaceChildren();
  localStorage.clear();
});

it('reads one person with a single-author selector when an author is set', () => {
  const x = vaultEnv({ signer: 'local' });
  const query: Record<string, any>[] = [];
  x.env.engine.open = vi.fn((q: Record<string, unknown>) => {
    query.push(q);
    return { id: 'x', near() {}, window() {}, visible() {}, close() {} };
  }) as never;
  saveViewState(x.env.instance, { author: AUTHOR });
  const dispose = mountNappletHome(x.el, x.env);
  expect(query).toHaveLength(1);
  expect(query[0]?.applet.filter).toMatchObject({ authors: [AUTHOR], limit: 64 });
  // The chosen person is a chip even before any napplet of theirs is known.
  expect(x.el.querySelector('.npeople .pkind.on')).not.toBeNull();
  dispose();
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

it('states what is there in each New tab hint, with no tagline', () => {
  for (const strings of [en, ja] as Record<string, string>[]) {
    expect(strings['view.emojis.hint']).not.toMatch(/Discover|探す・集める/);
    expect(strings['napplets.theirs']).toBeTruthy();
    expect(strings['napplets.everyone']).toBeTruthy();
  }
});
