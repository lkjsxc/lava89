// The Custom emoji tab: browse, search, direct lookup, save/remove, signed-out, and honest states.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Accounts, SubHandlers } from '../src/engine/client.ts';
import type { EmojiDiscoveryRow, SubState } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { mountEmojiTab } from '../src/views/emoji-tab.ts';
import { PUBKEY, success, vaultEnv } from './vault-ui-fixture.ts';

const author = (name: string) => ({ pubkey: 'b'.repeat(64), npub: 'npub1bbbb', name });
const row = (
  id: string,
  saved: boolean,
  extra: Partial<EmojiDiscoveryRow> = {},
): EmojiDiscoveryRow => ({
  kind: 'emojiSet',
  key: `emoji-set:${id}`,
  address: `30030:${'b'.repeat(64)}:${id}`,
  identifier: id,
  title: id === 'cats' ? 'Cats' : 'Kotoba',
  author: author('Aoi'),
  count: 2,
  preview: [{ code: `${id}-a`, url: 'https://example.com/a.png' }],
  available: true,
  naddr: `naddr1${id}`,
  createdAt: 1,
  saved,
  membershipKnown: true,
  emojis: [
    { code: `${id}-a`, url: 'https://example.com/a.png' },
    { code: `${id}-b`, url: 'https://example.com/b.png' },
  ],
  limited: false,
  relays: ['wss://relay.example.com'],
  ...extra,
});
const state = (phase: SubState['phase'], extra: Partial<SubState> = {}): SubState => ({
  phase,
  relaysAsked: 1,
  relaysAnswered: 1,
  ...extra,
});

function setup(active = PUBKEY, signer: 'local' | 'none' = 'local', lang: 'en' | 'ja' = 'en') {
  const x = vaultEnv({ signer });
  setLang(lang);
  const accounts = x.env.engine.accounts as unknown as { set(a: Accounts): void };
  if (!active) accounts.set({ active: undefined, accounts: [] });
  const opened: {
    query: Record<string, unknown>;
    h: SubHandlers;
    visible: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }[] = [];
  x.env.engine.open = vi.fn((query: Record<string, unknown>, h: SubHandlers) => {
    const sub = { query, h, visible: vi.fn(), close: vi.fn() };
    opened.push(sub);
    return { id: 'x', near() {}, window() {}, visible: sub.visible, close: sub.close };
  }) as never;
  const dispose = mountEmojiTab(x.el, x.env);
  const feed = (rows: EmojiDiscoveryRow[], s = state('live')) => {
    const sub = opened.at(-1)!;
    sub.h.rows(rows, true, true);
    sub.h.state?.(s);
  };
  return { ...x, opened, dispose, feed };
}
const input = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input')!;
const type = (el: HTMLElement, text: string) => {
  input(el).value = text;
  input(el).dispatchEvent(new Event('input'));
};
const saveButton = (el: HTMLElement, i = 0) =>
  el.querySelectorAll<HTMLButtonElement>('[data-f="save"]')[i]!;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
  setLang('en');
});

it('lists recent sets, filters locally and states the scope', () => {
  const x = setup();
  expect(x.opened[0]!.query).toMatchObject({ source: 'emoji-sets', account: PUBKEY });
  expect(x.opened[0]!.query).not.toHaveProperty('scope');
  x.feed([row('kotoba', true), row('cats', false)]);
  const cards = () => [...x.el.querySelectorAll('.ecat-card')];
  expect(cards()).toHaveLength(2);
  expect(cards()[0]!.querySelectorAll('.ecat-pic')).toHaveLength(1);
  expect(saveButton(x.el, 0).textContent).toBe('Remove');
  expect(saveButton(x.el, 1).textContent).toBe('Save');
  expect(x.el.querySelector('.ecat-scope')?.textContent).toMatch(/not a global index/);
  type(x.el, ':cats-a:');
  expect(cards()).toHaveLength(1);
  type(x.el, 'zzz');
  expect(x.el.querySelector('.fstate')?.textContent).toContain('zzz');
  expect(x.opened).toHaveLength(1); // Local search never asks the relays again.
  x.dispose();
});

const mode = (el: HTMLElement, m: string) =>
  el.querySelector<HTMLButtonElement>(`[data-mode="${m}"]`)!.click();
it('opens Following and one creator as their own engine scopes', () => {
  const x = setup();
  const yuki = { pubkey: 'c'.repeat(64), npub: 'npub1cccc', name: 'Yuki' };
  x.feed([row('kotoba', true), row('cats', false), row('garden', false, { author: yuki })]);
  mode(x.el, 'creators');
  expect(x.opened).toHaveLength(1); // Creators come from the same recent sample.
  const creators = [...x.el.querySelectorAll<HTMLElement>('[data-f="creator"]')];
  expect(creators.map((c) => c.textContent)).toEqual([
    expect.stringContaining('2 sets'),
    expect.stringContaining('1 set'),
  ]);
  expect(creators[0]!.textContent).toContain('Aoi');
  creators[1]!.click();
  expect(x.opened[1]!.query).toMatchObject({ scope: { type: 'author', pubkey: 'c'.repeat(64) } });
  x.feed([row('garden', false, { author: yuki })]);
  expect(x.el.querySelectorAll('.ecat-card')).toHaveLength(1);
  x.el.querySelector<HTMLElement>('.ecat-back')!.click();
  expect(x.opened.at(-1)!.query).not.toHaveProperty('scope');
  x.feed([row('cats', false)]);
  expect(x.el.querySelectorAll('[data-f="creator"]')).toHaveLength(1);
  mode(x.el, 'following');
  const following = x.opened.at(-1)!;
  expect(following.query).toMatchObject({ account: PUBKEY, scope: { type: 'following' } });
  // Only what the engine returns for the scope is drawn: the view never filters a wider sample.
  x.feed([row('cats', false)]);
  expect(x.el.querySelectorAll('.ecat-card')).toHaveLength(1);
  x.feed([], state('done'));
  expect(x.el.querySelector('.fstate')?.textContent).toMatch(/people you follow/);
  x.dispose();
});

it('asks nothing for Following when signed out and says why', () => {
  const x = setup('');
  mode(x.el, 'following');
  expect(x.opened.every((o) => !(o.query.scope as { type?: string } | undefined)?.type)).toBe(true);
  expect(x.el.querySelector('.fstate')?.textContent).toMatch(/Sign in to see sets by people/);
  x.dispose();
});

it('does not call an unknown membership saved or unsaved', () => {
  const x = setup();
  x.feed([row('cats', false, { membershipKnown: false })]);
  expect(x.el.querySelector('.ecat-chip')).toBeNull();
  expect(saveButton(x.el).title).toMatch(/not known/);
  x.dispose();
});

it('browses signed out with Save explained in text, not as a login wall', () => {
  const x = setup('');
  expect(x.opened[0]!.query).not.toHaveProperty('account');
  x.feed([row('cats', false)]);
  expect(saveButton(x.el).disabled).toBe(true);
  expect(x.el.querySelector('.ecat-status')?.textContent).toMatch(/Browsing is open to everyone/);
  expect(x.env.engine.act).not.toHaveBeenCalled();
  x.dispose();
});

it('explains a read-only account', () => {
  const x = setup(PUBKEY, 'none');
  x.feed([row('cats', false)]);
  expect(saveButton(x.el).disabled).toBe(true);
  expect(x.el.querySelector('.ecat-status')?.textContent).toMatch(/cannot sign/);
  x.dispose();
});

it('saves and removes with the naddr, and says saved only once a relay accepted', async () => {
  const x = setup();
  x.feed([row('cats', false)]);
  let finish!: (r: ReturnType<typeof success>) => void;
  vi.mocked(x.env.engine.act).mockImplementationOnce(
    (_a, watch) =>
      new Promise((done) => {
        finish = done;
        watch?.signed?.('id');
      }),
  );
  saveButton(x.el).click();
  expect(x.env.engine.act).toHaveBeenCalledWith(
    { a: 'emoji.edit', as: PUBKEY, change: { type: 'set', reference: 'naddr1cats' }, on: true },
    expect.anything(),
  );
  expect(x.el.querySelector('.ecat-status')?.textContent).toBe('Sending…');
  expect(saveButton(x.el).disabled).toBe(true);
  finish(success({ delivery: [{ relay: 'wss://a', state: 'ok' }] as never }));
  await vi.advanceTimersByTimeAsync(0);
  expect(x.el.querySelector('.ecat-status')?.textContent).toBe('Saved on 1 relays');
  // The engine says the set is now saved; the control becomes Remove.
  x.feed([row('cats', true)]);
  expect(saveButton(x.el).textContent).toBe('Remove');
  saveButton(x.el).click();
  expect(x.env.engine.act).toHaveBeenLastCalledWith(
    expect.objectContaining({ on: false }),
    expect.anything(),
  );
  x.dispose();
});

it('shows a failed save without claiming publication', async () => {
  const x = setup();
  x.feed([row('cats', false)]);
  vi.mocked(x.env.engine.act).mockResolvedValueOnce(
    success({ ok: false, error: { code: 'relay-unreachable' } }),
  );
  saveButton(x.el).click();
  await vi.advanceTimersByTimeAsync(0);
  expect(x.el.querySelector('.ecat-status.error')).not.toBeNull();
  expect(x.el.querySelector('.ecat-status')?.textContent).not.toMatch(/^Saved on/);
  x.dispose();
});

it('looks up a pasted address directly and reports loading, found, not found and invalid', () => {
  const x = setup();
  x.feed([row('kotoba', true), row('cats', false)]);
  type(x.el, 'nostr:naddr1cats');
  expect(x.el.querySelectorAll('.ecat-card')).toHaveLength(2); // Debounced: nothing asked yet.
  vi.advanceTimersByTime(250);
  expect(x.opened).toHaveLength(2);
  expect(x.opened[1]!.query).toMatchObject({ source: 'emoji-sets', ref: 'nostr:naddr1cats' });
  expect(x.opened[0]!.close).toHaveBeenCalled();
  x.opened[1]!.h.rows([], true, true);
  x.opened[1]!.h.state?.(state('cache', { relaysAnswered: 0 }));
  expect(x.el.querySelector('.fstate')?.textContent).toMatch(/Looking for this set/);
  x.feed([], state('done'));
  expect(x.el.querySelector('.fstate')?.textContent).toMatch(/Not found on your relays/);
  x.feed([row('cats', false)], state('done'));
  expect(x.el.querySelectorAll('.ecat-card')).toHaveLength(1);
  x.feed([], state('failed', { error: 'invalid-emoji-set' }));
  expect(x.el.querySelector('.fstate')?.textContent).toMatch(/not a valid emoji set/);
  type(x.el, '');
  vi.advanceTimersByTime(250);
  expect(x.opened.at(-1)!.query).not.toHaveProperty('ref');
  x.dispose();
});

it('opens a set with its full grid, copy actions and observed source relays', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const x = setup();
  x.feed([row('cats', false)]);
  x.el.querySelector<HTMLElement>('.ecat-card')!.click();
  const detail = x.opened.at(-1)!;
  expect(detail.query).toMatchObject({ ref: expect.stringContaining('30030:') });
  detail.h.rows([row('cats', false)], true, true);
  expect(x.el.querySelectorAll('.ecat-cell')).toHaveLength(2);
  expect(x.el.querySelector('.ecat-relays')?.textContent).toContain('wss://relay.example.com');
  expect(x.el.querySelector('.ecat-relays')?.textContent).toMatch(/Others may carry it too/);
  x.el.querySelector<HTMLElement>('.ecat-cell')!.click();
  expect(writeText).toHaveBeenCalledWith(':cats-a:');
  [...x.el.querySelectorAll<HTMLElement>('.ecat-actions .btn')].at(-1)!.click();
  expect(writeText).toHaveBeenLastCalledWith('naddr1cats');
  x.el.querySelector<HTMLElement>('.ecat-back')!.click();
  expect(detail.close).toHaveBeenCalled();
  expect(x.el.querySelectorAll('.ecat-card')).toHaveLength(1);
  vi.unstubAllGlobals();
  x.dispose();
});

it('pauses when hidden, reopens for another account and closes on unmount', () => {
  const x = setup();
  (x.env.visible as unknown as { set(v: boolean): void }).set(false);
  expect(x.opened[0]!.visible).toHaveBeenLastCalledWith(false);
  const accounts = x.env.engine.accounts as unknown as { set(a: Accounts): void };
  accounts.set({ active: undefined, accounts: [] });
  expect(x.opened).toHaveLength(2);
  expect(x.opened[1]!.query).not.toHaveProperty('account');
  x.dispose();
  expect(x.opened[1]!.close).toHaveBeenCalled();
});

it('draws every string in Japanese too', () => {
  const x = setup('', 'local', 'ja');
  x.feed([row('cats', false)]);
  expect(x.el.querySelector('.ecat-scope')?.textContent).toMatch(/索引/);
  expect(x.el.querySelector('.ecat-status')?.textContent).toMatch(/ログイン/);
  x.dispose();
});

it('shows a published set whose membership failed apart, and retries only the membership', async () => {
  const x = setup();
  x.el.querySelector<HTMLElement>('[data-section="create"]')!.click();
  const field = (f: string) => x.el.querySelector<HTMLInputElement>(`[data-f="${f}"]`)!;
  field('title').value = 'Mine';
  field('title').dispatchEvent(new Event('input'));
  field('address').click();
  field('code').value = 'mine-a';
  field('code').dispatchEvent(new Event('input'));
  field('url').value = 'https://example.com/a.png';
  field('url').dispatchEvent(new Event('input'));
  const ok = success({ delivery: [{ relay: 'wss://a', state: 'ok' }] as never });
  vi.mocked(x.env.engine.act)
    .mockResolvedValueOnce(ok)
    .mockResolvedValueOnce(success({ ok: false, error: { code: 'relay-unreachable' } }))
    .mockResolvedValueOnce(ok);
  field('publish').click();
  await vi.advanceTimersByTimeAsync(0);
  const calls = vi.mocked(x.env.engine.act).mock.calls.map(([a]) => a.a);
  expect(calls).toEqual(['emoji.set', 'emoji.edit']);
  expect(x.el.querySelector('[data-step="ecat.make.stepSet"]')?.textContent).toMatch(
    /Accepted by 1 relay/,
  );
  expect(x.el.querySelector('[data-step="ecat.make.stepKeep"].error')).not.toBeNull();
  expect(field('publish').textContent).toBe('Retry adding to my emoji');
  field('publish').click();
  await vi.advanceTimersByTimeAsync(0);
  const last = vi.mocked(x.env.engine.act).mock.calls.at(-1)![0];
  expect(last).toMatchObject({ a: 'emoji.edit', on: true, change: { type: 'set' } });
  expect(vi.mocked(x.env.engine.act).mock.calls.filter(([a]) => a.a === 'emoji.set')).toHaveLength(
    1,
  );
  expect(x.el.querySelector('[data-step="ecat.make.stepKeep"]')?.textContent).toMatch(/Accepted/);
  x.dispose();
});
