import { afterEach, expect, it, vi } from 'vitest';
import type { ToEngine } from '../src/engine/protocol.ts';
import { coalesceReadingHints } from '../src/engine/reading-hints.ts';
import { avatar } from '../src/views/avatars.ts';
import { avatarFixture, resetAvatarFixtures, settleAvatars } from './avatar-support.ts';

afterEach(() => {
  resetAvatarFixtures();
  vi.useRealTimers();
});

it('reads one face box per scroll frame, without measuring the other tile', async () => {
  const x = avatarFixture();
  const scrolled = document.createElement('div');
  const other = document.createElement('div');
  x.root.append(scrolled, other);
  const a = avatar(x.author('https://a.test/scroll'));
  const b = avatar(x.author('https://a.test/other'));
  a.dataset.y = b.dataset.y = String(innerHeight * 3);
  scrolled.append(a);
  other.append(b);
  await settleAvatars();
  const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  rect.mockClear();
  const calls = (node: HTMLElement) =>
    rect.mock.contexts.filter((target) => target === node).length;
  // Repeated scroll events in one animation frame must not re-read the entire app.
  for (let i = 0; i < 8; i++) scrolled.dispatchEvent(new Event('scroll'));
  await new Promise(requestAnimationFrame);
  expect(calls(a)).toBe(1);
  expect(calls(b)).toBe(0);
  a.dataset.y = '20';
  scrolled.dispatchEvent(new Event('scroll'));
  await new Promise(requestAnimationFrame);
  expect(x.wants().some((m) => m.url === 'https://a.test/scroll' && !m.rank)).toBe(true);
  expect(calls(b)).toBe(0);
});

it('sends leading and latest reading hints, never delays an explicit window or close', () => {
  vi.useFakeTimers();
  const sent: ToEngine[] = [];
  const transport = coalesceReadingHints({
    post: (message) => sent.push(message),
    listen() {},
    close() {},
  });
  const read = (key: string | null) => transport.post({ t: 'reading', sub: 's', key });
  read('first');
  for (let i = 0; i < 9; i++) {
    vi.advanceTimersByTime(50);
    read(String(i));
  }
  expect(sent).toEqual([{ t: 'reading', sub: 's', key: 'first' }]);
  vi.advanceTimersByTime(50);
  expect(sent.at(-1)).toEqual({ t: 'reading', sub: 's', key: '8' });
  read('window-key');
  transport.post({ t: 'window', sub: 's', anchor: 'top', before: 0, after: 60 });
  expect(sent.slice(-2)).toEqual([
    { t: 'reading', sub: 's', key: 'window-key' },
    { t: 'window', sub: 's', anchor: 'top', before: 0, after: 60 },
  ]);
  read('closed-key');
  transport.post({ t: 'close', sub: 's' });
  expect(sent.slice(-2)).toEqual([
    { t: 'reading', sub: 's', key: 'closed-key' },
    { t: 'close', sub: 's' },
  ]);
  vi.advanceTimersByTime(1000);
  expect(sent).toHaveLength(6);
  transport.close();
});

it('discards a superseded reading, clears immediately, and cancels on transport disposal', () => {
  vi.useFakeTimers();
  const sent: ToEngine[] = [];
  const transport = coalesceReadingHints({
    post: (message) => sent.push(message),
    listen() {},
    close() {},
  });
  const read = (sub: string, key: string | null) => transport.post({ t: 'reading', sub, key });
  read('a', 'one');
  read('b', 'other');
  read('a', 'two');
  read('a', 'one');
  vi.advanceTimersByTime(500);
  expect(sent).toHaveLength(2);
  read('a', 'three');
  read('a', 'four');
  read('a', null);
  expect(sent.at(-1)).toEqual({ t: 'reading', sub: 'a', key: null });
  read('a', 'late');
  transport.close();
  vi.advanceTimersByTime(500);
  expect(sent).toHaveLength(4);
});
