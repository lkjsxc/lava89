import { afterEach, describe, expect, it, vi } from 'vitest';
import { h } from '../src/shared/h.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSettings, parseSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { type BarState, mountFeedBar } from '../src/views/feed-bar.ts';
import type { ViewEnv } from '../src/views/registry.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  setLang('en');
});

it('keeps Clear clickable when an account redraw was deferred during typing', async () => {
  const accounts = createSignal({ accounts: [] });
  const env = {
    settings: createSettings(),
    engine: { accounts, info: createSignal({ version: 5 }), me: () => '' },
    visible: createSignal(true),
    menu: vi.fn(),
  } as unknown as ViewEnv;
  const slot = h('div');
  const el = h('div', {}, slot);
  document.body.append(el);
  const state: BarState = { filter: { text: 'fixture', open: true } };
  const reopen = vi.fn();
  const off = mountFeedBar({ kind: 'global', el, slot, state, env, save: vi.fn(), reopen });
  try {
    slot.querySelector<HTMLInputElement>('.rbar input')!.focus();
    accounts.set({ accounts: [] });
    const clear = slot.querySelector<HTMLButtonElement>('.rclear')!;
    // A browser focuses the button between pointerdown and click. Pending
    // redraws must not detach that target before pointerup can activate it.
    clear.focus();
    await Promise.resolve();
    expect(clear.isConnected).toBe(true);
    clear.click();
    expect(state.filter).toEqual({});
    expect(reopen).toHaveBeenCalledOnce();
    const fresh = slot.querySelector<HTMLInputElement>('.rbar input')!;
    expect(fresh.value).toBe('');
    fresh.value = 'fixture';
    fresh.dispatchEvent(new Event('input'));
    fresh.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(reopen).toHaveBeenCalledTimes(2);
    expect(slot.querySelector<HTMLButtonElement>('.rtoggle')!.getAttribute('aria-expanded')).toBe(
      'false',
    );
  } finally {
    off();
  }
});

it('asks Home again with notifications once the engine says it understands them', () => {
  const info = createSignal<{ version: number } | undefined>(undefined);
  const env = {
    settings: createSettings(),
    engine: { accounts: createSignal({ accounts: [] }), info, me: () => 'me' },
    visible: createSignal(true),
    menu: vi.fn(),
  } as unknown as ViewEnv;
  const slot = h('div');
  const el = h('div', {}, slot);
  document.body.append(el);
  // The phone's Home: notifications flow in, nothing is narrowed.
  const state: BarState = { filter: { news: true } };
  const reopen = vi.fn();
  const off = mountFeedBar({ kind: 'home', el, slot, state, env, save: vi.fn(), reopen });
  try {
    info.set({ version: 5 });
    expect(reopen).toHaveBeenCalledOnce();
    info.set({ version: 5 });
    expect(reopen).toHaveBeenCalledOnce();
  } finally {
    off();
  }
});

it('does not ask an unfiltered Home again when the engine speaks', () => {
  const info = createSignal<{ version: number } | undefined>(undefined);
  const env = {
    settings: createSettings(),
    engine: { accounts: createSignal({ accounts: [] }), info, me: () => 'me' },
    visible: createSignal(true),
    menu: vi.fn(),
  } as unknown as ViewEnv;
  const slot = h('div');
  const el = h('div', {}, slot);
  document.body.append(el);
  const reopen = vi.fn();
  const off = mountFeedBar({ kind: 'home', el, slot, state: {}, env, save: vi.fn(), reopen });
  try {
    info.set({ version: 5 });
    expect(reopen).not.toHaveBeenCalled();
  } finally {
    off();
  }
});

describe('showing and hiding the row', () => {
  const phone = (on: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: on && query.includes('480px'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  const mount = (kind: string, state: BarState) => {
    let items: () => readonly { label: string; run(): void }[] = () => [];
    const env = {
      settings: createSettings(),
      engine: {
        accounts: createSignal({ accounts: [] }),
        info: createSignal({ version: 5 }),
        me: () => 'me',
      },
      visible: createSignal(true),
      menu: (next: typeof items) => void (items = next),
    } as unknown as ViewEnv;
    const slot = h('div');
    const el = h('div', {}, slot);
    document.body.append(el);
    const [save, reopen] = [vi.fn(), vi.fn()];
    const off = mountFeedBar({ kind, el, slot, state, env, save, reopen });
    return { env, slot, el, save, reopen, off, item: () => items()[0]! };
  };
  afterEach(() => vi.unstubAllGlobals());

  it.each(['home', 'notifications'])('hides and shows the row of %s from the menu', (kind) => {
    phone(false);
    const state: BarState = {};
    const x = mount(kind, state);
    expect(x.slot.childElementCount).toBe(1);
    expect(x.item().label).toBe('Hide filter row');
    x.item().run();
    expect(x.slot.childElementCount).toBe(0);
    expect(state.row).toBe(false);
    expect(x.save).toHaveBeenCalled();
    x.off();
    // The tab remembers it, whatever the setting says.
    const again = mount(kind, state);
    again.env.settings.patch({ filterRow: 'show' });
    expect(again.slot.childElementCount).toBe(0);
    expect(again.item().label).toBe('Show filter row');
    again.item().run();
    expect(again.slot.childElementCount).toBe(1);
    // Back at what the setting gives, the tab follows the setting again.
    expect(state.row).toBeUndefined();
    expect(again.reopen).not.toHaveBeenCalled();
    again.off();
  });

  it('starts hidden on a phone, and a tab that shows it keeps it', () => {
    phone(true);
    const state: BarState = { filter: { news: true } };
    const x = mount('home', state);
    expect(x.slot.childElementCount).toBe(0);
    x.item().run();
    expect(x.slot.childElementCount).toBe(1);
    expect(state.row).toBe(true);
    x.off();
    const again = mount('home', state);
    expect(again.slot.childElementCount).toBe(1);
    again.off();
  });

  it.each([
    ['home', { filter: { text: 'cats', news: true } }, { filter: { news: true } }],
    ['notifications', { only: ['zap'] }, { only: [] }],
  ] as const)('never hides a filter in use: %s takes it back first', (kind, before, after) => {
    phone(true);
    const state = structuredClone(before) as BarState;
    const x = mount(kind, state);
    expect(x.slot.childElementCount).toBe(1);
    expect(x.item().label).toBe('Clear filter and hide its row');
    x.item().run();
    expect(x.slot.childElementCount).toBe(0);
    expect(state).toMatchObject(after);
    expect(x.reopen).toHaveBeenCalledOnce();
    x.off();
  });

  it('keeps the row off for a reader who had switched it off', () => {
    expect(parseSettings({ showFilters: false }).filterRow).toBe('hide');
    expect(parseSettings({ showFilters: true }).filterRow).toBe('wide');
    expect(parseSettings({}).filterRow).toBe('wide');
  });
});
