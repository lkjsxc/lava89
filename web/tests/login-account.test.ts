// Login and Accounts are separate tabs (owner Post 258300): Login holds every way in with the key field in view,
// Accounts the cards of the accounts on this device with every action inside its card, and a change of the account in
// use is said in words. Documentation opens tabs from its prose (owner Post 258418).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, Author } from '../src/engine/protocol.ts';
import { FIGURES, figureOf, OPENABLE, openOf } from '../src/shared/guide-figures.ts';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { mountAccount } from '../src/views/account.ts';
import { watchActiveAccount } from '../src/views/account-switch.ts';
import { prose } from '../src/views/docs.ts';
import { mountLogin } from '../src/views/login.ts';
import { person, setup } from './wishes-support.ts';

const bob: Author = { pubkey: 'b'.repeat(64), npub: 'npub1bob', name: 'Bob' };
const local = (author: Author): Account => ({ author, signer: 'local', unread: 0 }) as Account;

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

describe('Login tab', () => {
  it('offers every way in, the key field in view, and says who is signed in', () => {
    const x = setup();
    const dispose = mountLogin(x.el, x.env);
    for (const f of ['extension', 'create', 'key'])
      expect(x.el.querySelector(`[data-f="${f}"]`), f).not.toBeNull();
    const field = x.el.querySelector<HTMLInputElement>('input[name="lava89-key"]')!;
    expect(field.closest('details')).toBeNull();
    expect(x.el.querySelector('.lg-who')?.textContent).toContain('Signed in as Alice');
    dispose();
  });

  it('hands over to Accounts and closes once an account it added is in use', () => {
    const x = setup();
    const go = vi.fn();
    const close = vi.fn();
    Object.assign(x.env, { go, close });
    const dispose = mountLogin(x.el, x.env);
    x.engine.accounts.set({ active: bob.pubkey, accounts: [local(person), local(bob)] });
    expect(go).toHaveBeenCalledWith('account');
    expect(close).toHaveBeenCalledOnce();
    dispose();
  });
});

describe('Accounts tab', () => {
  it('puts each account in a card with its actions inside, and says which one is in use', async () => {
    const x = setup();
    x.engine.accounts.set({ active: person.pubkey, accounts: [local(person), local(bob)] });
    const dispose = mountAccount(x.el, x.env);
    const cards = [...x.el.querySelectorAll<HTMLElement>('.alist > .arow')];
    expect(cards).toHaveLength(2);
    expect(cards[0]!.classList.contains('on')).toBe(true);
    expect(cards[0]!.querySelector('.abadge')?.textContent).toBe('In use');
    expect(cards[0]!.querySelector('[data-f="switch"]')).toBeNull();
    for (const card of cards)
      for (const button of card.querySelectorAll('.abtns button'))
        expect(card.contains(button)).toBe(true);
    // No sign-in form here any more: that is the Login tab's.
    expect(x.el.querySelector('input[name="lava89-key"]')).toBeNull();
    cards[1]!.querySelector<HTMLButtonElement>('[data-f="switch"]')!.click();
    await Promise.resolve();
    expect(x.act).toHaveBeenCalledWith({ a: 'account.use', pubkey: bob.pubkey });
    dispose();
  });

  it('with no account, leads to Login', () => {
    const x = setup();
    x.engine.accounts.set({ active: undefined, accounts: [] });
    const go = vi.fn();
    Object.assign(x.env, { go });
    const dispose = mountAccount(x.el, x.env);
    const empty = x.el.querySelector<HTMLElement>('.acct-empty')!;
    expect(empty.hidden).toBe(false);
    empty.querySelector<HTMLButtonElement>('[data-f="login"]')!.click();
    expect(go).toHaveBeenCalledWith('login', 'extension');
    dispose();
  });
});

describe('the account in use', () => {
  it('is said when it changes, not while the engine confirms the remembered one', () => {
    const x = setup();
    const phase = { get: () => ({ phase: 'ready' }), subscribe: () => () => {} };
    const stop = watchActiveAccount(
      { accounts: x.engine.accounts, accountState: phase } as never,
      x.env.layer,
    );
    x.engine.accounts.set({ active: bob.pubkey, accounts: [local(person), local(bob)] });
    expect(x.env.layer.textContent).toContain('Now using Bob');
    stop();
  });
});

describe('Documentation opens tabs', () => {
  const markers = (table: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(table)
        .map(([key, text]) => [key, text.split('\n\n').flatMap((b) => openOf(b) ?? [])] as const)
        .filter(([, kinds]) => kinds.length),
    );
  it('from markers placed alike in both languages', () => {
    const inEn = markers(en as Record<string, string>);
    expect(markers(ja as Record<string, string>)).toEqual(inEn);
    expect(inEn['docs.guide.accounts.b']).toEqual(['login', 'account']);
    expect(inEn['docs.keys.b']).toEqual(['login']);
    expect(openOf('[[open:napplet]]')).toBeUndefined();
    expect(OPENABLE).toContain('login');
  });
  it('with no marker the page would show as literal text', () => {
    // prose() turns a block into a button or a figure only when the whole block is a marker it knows; any other
    // [[…]] (an unknown tab such as [[open:napplet]], a typo, or a marker inside a sentence) would be printed as is.
    const stray = (table: Record<string, string>) =>
      Object.entries(table).flatMap(([key, text]) =>
        text
          .split('\n\n')
          .filter((b) => b.includes('[['))
          .filter((b) => !openOf(b) && !(figureOf(b) && FIGURES[figureOf(b)!]))
          .map((b) => `${key}: ${b.trim().slice(0, 60)}`),
      );
    expect(stray(en as Record<string, string>)).toEqual([]);
    expect(stray(ja as Record<string, string>)).toEqual([]);
    expect(stray({ probe: 'Intro\n\n[[open:napplet]]\n\nSee [[open:login]] here' })).toHaveLength(
      2,
    );
  });
  it('as a button that opens the tab', () => {
    const open = vi.fn();
    const [p] = prose('[[open:login]]', open);
    const button = p!.querySelector('button')!;
    expect(button.textContent).toBe('Open Login');
    button.click();
    expect(open).toHaveBeenCalledWith('login', button);
    expect(prose('[[open:login]]')).toEqual([]);
  });
});
