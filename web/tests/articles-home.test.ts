// The Articles tab: a home with Write inside it, a way back, and the old `write` tab kind opening at Write.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SubHandlers } from '../src/engine/client.ts';
import { setLang } from '../src/shared/i18n.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { mountArticles } from '../src/views/articles.ts';
import { PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

function setup(first: 'home' | 'write') {
  const x = vaultEnv({ signer: 'local' });
  const query: Record<string, unknown>[] = [];
  let follows: SubHandlers | undefined;
  x.env.engine.open = vi.fn((q: Record<string, unknown>, handlers: SubHandlers) => {
    query.push(q);
    if (q.source === 'following') follows = handlers;
    return { id: 'x', near() {}, window() {}, visible() {}, close() {} };
  }) as never;
  const dispose = mountArticles(first)(x.el, x.env);
  return { ...x, query, dispose, follows: () => follows! };
}
beforeEach(() => {
  localStorage.clear();
  setLang('en');
});
afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

it('opens at the home, goes into Write and comes back', () => {
  const x = setup('home');
  expect(x.query[0]).toMatchObject({ source: 'home', account: PUBKEY, show: 'articles' });
  expect(x.el.querySelector('.wtitle')).toBeNull();
  x.el.querySelector<HTMLButtonElement>('.hub-header .btn')!.click();
  expect(x.el.querySelector('.wtitle')).not.toBeNull();
  x.el.querySelector<HTMLButtonElement>('.wback')!.click();
  expect(x.el.querySelector('.ahome')).not.toBeNull();
  expect(x.el.querySelector('.wtitle')).toBeNull();
});

it('keeps a typed draft on the home and continues it in Write', () => {
  const x = setup('write');
  const title = x.el.querySelector<HTMLTextAreaElement>('.wtitle')!;
  title.value = 'Kept words';
  title.dispatchEvent(new Event('input'));
  x.el.querySelector<HTMLButtonElement>('.wback')!.click();
  x.el.querySelector<HTMLButtonElement>('[data-section="yours"]')!.click();
  expect(x.el.querySelector('.wdraft-open')?.textContent).toContain('Kept words');
  x.el.querySelector<HTMLButtonElement>('.wdraft-open')!.click();
  expect(x.el.querySelector<HTMLTextAreaElement>('.wtitle')!.value).toBe('Kept words');
});

it('switches between followed and own articles and remembers the choice', () => {
  const x = setup('home');
  const [following, everyone, yours] = [
    ...x.el.querySelectorAll<HTMLButtonElement>('.ahome .pkind'),
  ];
  expect(following!.getAttribute('aria-selected')).toBe('true');
  everyone!.click();
  expect(x.query.at(-1)).toMatchObject({ source: 'global', show: 'articles' });
  yours!.click();
  expect(x.query.at(-1)).toMatchObject({ source: 'profile', pubkey: PUBKEY, show: 'articles' });
  x.dispose();
  const again = mountArticles('home')(x.el, x.env);
  expect(x.el.querySelector('.pkind.on')?.textContent).toBe('Yours');
  again();
});

it('defaults to Everyone for a verified empty follow list and keeps an explicit Following choice', () => {
  const x = setup('home');
  x.follows().rows([], true, false);
  expect(x.el.querySelector('.pkind.on')?.textContent).toBe('Following');
  x.follows().state?.({ phase: 'live', relaysAsked: 1, relaysAnswered: 1 });
  expect(x.el.querySelector('.pkind.on')?.textContent).toBe('Everyone');
  expect(x.query.at(-1)).toMatchObject({ source: 'global', show: 'articles' });
  x.el.querySelector<HTMLButtonElement>('[data-section="followed"]')!.click();
  expect(x.el.querySelector('.pkind.on')?.textContent).toBe('Following');
  x.dispose();
  const again = mountArticles('home')(x.el, x.env);
  expect(x.el.querySelector('.pkind.on')?.textContent).toBe('Following');
  again();
});

it('opens Account from the signed-out primary action', () => {
  const x = setup('home');
  x.accounts.set({ accounts: [] });
  const button = x.el.querySelector<HTMLButtonElement>('.hub-primary')!;
  expect(button.textContent).toBe('Sign in to write');
  button.click();
  expect(x.open).toHaveBeenCalledWith('account');
  x.dispose();
});

it('has no tagline copy', () => {
  expect(en).not.toHaveProperty('view.write.hint');
  expect(ja).not.toHaveProperty('view.write.hint');
});

it('drops the picks section once it settles empty and keeps it while it loads', () => {
  const x = setup('home');
  let answer: ((r: { rows: never[]; pending: boolean; failed?: boolean }) => void) | undefined;
  (x.env.engine as { activity?: unknown }).activity = {
    watch: (_q: unknown, on: typeof answer) => {
      answer = on;
      return () => {};
    },
  };
  x.el.querySelector<HTMLButtonElement>('[data-section="everyone"]')!.click();
  x.el.querySelector<HTMLButtonElement>('[data-section="followed"]')!.click();
  const heads = () => [...x.el.querySelectorAll('.ahome-body .hub-section-head')].length;
  answer!({ rows: [], pending: true });
  expect(heads()).toBe(2);
  answer!({ rows: [], pending: false });
  expect(heads()).toBe(0);
  expect(x.el.querySelector('.ahome-body .list')).not.toBeNull();
  answer!({ rows: [], pending: false, failed: true });
  expect(heads()).toBe(2);
});
