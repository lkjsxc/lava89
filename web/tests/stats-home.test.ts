import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineStats } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountStats } from '../src/views/stats.ts';

const counts = (bytesIn: number, bytesOut: number) => ({
  bytesIn,
  bytesOut,
  eventsReceived: 12,
  eventsSent: 3,
});
const stats = {
  relays: [],
  totals: {
    eventsStored: 0,
    cacheBytes: 0,
    subscriptions: 0,
    servedFromCache: 0,
    servedFromNetwork: 0,
  },
  orchestration: { relaysCoveringFollowSet: 0, requestsCoalesced: 0 },
  traffic: {
    startedAt: Date.UTC(2026, 11, 1, 3, 0),
    total: { bytesIn: 2_500_000, bytesOut: 40_000, eventsReceived: 1234, eventsSent: 5 },
    relays: [
      { url: 'wss://small.example', ...counts(100, 10) },
      { url: 'wss://big.example', ...counts(2_000_000, 30_000) },
    ],
  },
} as unknown as EngineStats;
beforeEach(() => {
  vi.useFakeTimers();
  setLang('en');
});
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

function mount(instance: string) {
  const act = vi.fn(async () => ({ t: 'result', req: 'r', ok: true }));
  const open = vi.fn();
  const el = document.createElement('div');
  document.body.append(el);
  const off = mountStats(el, {
    instance,
    visible: createSignal(true),
    menu() {},
    open,
    engine: {
      stats: async () => stats,
      act,
      me: () => '',
      accounts: createSignal({}),
      open: () => ({ visible() {}, close() {}, window() {} }),
    },
  } as unknown as ViewEnv);
  return { el, act, off, open };
}

it('the main page shows plain traffic figures, the top relays and links, and says what is counted once', async () => {
  const { el, off } = mount('stats-home');
  await vi.advanceTimersByTimeAsync(0);
  const vals = [...el.querySelectorAll('.sfig .sval')].map((n) => n.textContent);
  expect(vals).toEqual(['2.5 MB', '40 kB', '1,234', '5']);
  expect([...el.querySelectorAll('.stoprow')].map((r) => r.textContent?.slice(0, 3))).toEqual([
    'big',
    'sma',
  ]);
  expect(el.textContent).toContain(
    'Counts only the data inside messages, not connection overhead.',
  );
  expect(el.textContent?.match(/not connection overhead/g)).toHaveLength(1);
  expect([...el.querySelectorAll('.slink')].map((n) => n.getAttribute('data-page'))).toEqual([
    'overview',
    'requests',
    'signer',
  ]);
  off();
});

it('All relays leads to the full table and back', async () => {
  const { el, off } = mount('stats-all');
  await vi.advanceTimersByTimeAsync(0);
  el.querySelector<HTMLElement>('[data-f="all-relays"]')!.click();
  expect(el.querySelector('.relay-stats')).not.toBeNull();
  expect(el.querySelector('.stop')).toBeNull();
  el.querySelector<HTMLElement>('[data-f="stats-back"]')!.click();
  expect(el.querySelector('.stop')).not.toBeNull();
  off();
});

it('reset asks first and resets only on confirm', async () => {
  const { el, act, off } = mount('stats-reset');
  await vi.advanceTimersByTimeAsync(0);
  el.querySelector<HTMLElement>('[data-f="reset"]')!.click();
  expect(act).not.toHaveBeenCalled();
  expect(el.querySelector('.sconfirm')?.hasAttribute('hidden')).toBe(false);
  el.querySelector<HTMLElement>('[data-f="reset-no"]')!.click();
  expect(act).not.toHaveBeenCalled();
  el.querySelector<HTMLElement>('[data-f="reset"]')!.click();
  el.querySelector<HTMLElement>('[data-f="reset-yes"]')!.click();
  expect(act).toHaveBeenCalledTimes(1);
  expect(act).toHaveBeenCalledWith({ a: 'traffic.reset' });
  off();
});
