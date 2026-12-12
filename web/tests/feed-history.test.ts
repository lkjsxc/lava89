import { afterEach, expect, it, vi } from 'vitest';
import type { Row } from '../src/engine/protocol.ts';
import { createFeedHistory } from '../src/views/feed-history.ts';

const row = (key: string, at: number) =>
  ({ kind: 'note', key, at }) as Extract<Row, { kind: 'note' }>;
const recent = row('recent', 20);
const older = row('older', 10);

function fixture() {
  vi.useFakeTimers();
  const request = vi.fn();
  const land = vi.fn();
  let enabled = true;
  const history = createFeedHistory({ enabled: () => enabled, request, land });
  const text = () => history.el.querySelector('[role="status"]')?.textContent;
  const hide = () => ((enabled = false), history.reset());
  return { history, request, land, text, hide };
}

afterEach(() => {
  vi.useRealTimers();
});

// Post 233956: the arriving rows are the news; no "loaded" line is left behind.
it('keeps a wheel demand pending through an unchanged window and says nothing once rows arrive', () => {
  const { history, land, text } = fixture();
  history.tail(recent.key, 1, recent.at);
  history.update([recent], false);
  expect(text()).toBe('Loading older notes…');
  expect(history.el.hidden).toBe(false);
  history.update([recent, older], false);
  expect(history.el.hidden).toBe(true);
  expect(land).not.toHaveBeenCalled();
});

it('goes straight to the end of history when the arriving page reaches it', () => {
  const { history, text } = fixture();
  history.tail(recent.key, 1, recent.at);
  history.update([recent, older], true);
  expect(text()).toBe('You’ve reached the earliest available note.');
});

it('shows the next page loading at once when paging starts another demand immediately', () => {
  const { history, text } = fixture();
  history.tail(recent.key, 1, recent.at);
  history.update([recent, older], false);
  history.tail(older.key, 2, older.at);
  expect(text()).toBe('Loading older notes…');
});

it('recognizes an older row if the requested tail leaves the window', () => {
  const { history } = fixture();
  history.tail(recent.key, 1, recent.at);
  history.update([older], false);
  expect(history.waiting()).toBe(false);
  expect(history.el.hidden).toBe(true);
});

it('moves an open rail seek only when older rows arrive or the available end settles', () => {
  const { history, land, text } = fixture();
  history.rail({ month: 1, offset: 0 }, 1, recent.at);
  history.update([recent], false);
  expect(land).not.toHaveBeenCalled();
  history.update([recent, older], false);
  expect(land).toHaveBeenLastCalledWith(older.key);
  history.rail({ month: 1, offset: 1 }, 2, older.at, older.key);
  history.update([recent, older], true);
  expect(land).toHaveBeenLastCalledWith(older.key);
  expect(text()).toBe('You’ve reached the earliest available note.');
});

it('retries the same window after a failed attempt and stops tracking a hidden view', () => {
  const { history, request, land, text, hide } = fixture();
  history.tail(recent.key, 1, recent.at);
  history.stalled();
  expect(text()).toBe('Couldn’t load older notes.');
  history.el.querySelector('button')?.click();
  expect(request).toHaveBeenLastCalledWith(
    { origin: 'tail', anchor: { key: recent.key }, before: 1, at: recent.at },
    true,
  );
  expect(history.waiting()).toBe(true);
  hide();
  history.update([recent, older], true);
  vi.runAllTimers();
  expect(history.el.hidden).toBe(true);
  expect(land).not.toHaveBeenCalled();
});
