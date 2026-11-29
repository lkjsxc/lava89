// The offline line (owner, 2026-11-29): shown above the top bar once the browser has been offline for a moment or no
// relay has been connected for a while; gone the moment a connection returns; never for a short blip.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Engine } from '../src/engine/client.ts';
import { createSignal } from '../src/shared/signal.ts';
import { mountOfflineLine } from '../src/ui/offline-line.ts';

let online = true;
beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(connected = 2) {
  const status = createSignal({ connected, wanted: 3, offline: false });
  const app = document.createElement('div');
  const bar = document.createElement('header');
  app.append(bar);
  document.body.append(app);
  const dispose = mountOfflineLine(app, bar, { status } as unknown as Engine);
  const line = app.firstElementChild as HTMLElement;
  return { status, line, bar, dispose };
}

it('sits above the bar and shows after the browser stays offline, then leaves on return', () => {
  const m = mount();
  expect(m.line.nextElementSibling).toBe(m.bar);
  expect(m.line.hidden).toBe(true);
  online = false;
  window.dispatchEvent(new Event('offline'));
  vi.advanceTimersByTime(1_000);
  expect(m.line.hidden).toBe(true);
  vi.advanceTimersByTime(1_100);
  expect(m.line.hidden).toBe(false);
  expect(m.line.getAttribute('role')).toBe('status');
  online = true;
  window.dispatchEvent(new Event('online'));
  expect(m.line.hidden).toBe(true);
});

it('ignores a short blip', () => {
  const m = mount();
  online = false;
  window.dispatchEvent(new Event('offline'));
  vi.advanceTimersByTime(500);
  online = true;
  window.dispatchEvent(new Event('online'));
  vi.advanceTimersByTime(5_000);
  expect(m.line.hidden).toBe(true);
});

it('shows when no relay has been connected for ten seconds, and leaves when one connects', () => {
  const m = mount(0);
  vi.advanceTimersByTime(9_000);
  expect(m.line.hidden).toBe(true);
  vi.advanceTimersByTime(1_100);
  expect(m.line.hidden).toBe(false);
  m.status.set({ connected: 1, wanted: 3, offline: false });
  expect(m.line.hidden).toBe(true);
  m.dispose();
  expect(m.line.isConnected).toBe(false);
});
