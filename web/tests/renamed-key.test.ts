import { afterEach, expect, it, vi } from 'vitest';
import { renamedKey } from '../src/shared/renamed-key.ts';

const previous = 'lkjstr:fixture';
const next = 'lava89:fixture';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('copies old records verbatim, verifies and leaves the original intact', () => {
  localStorage.setItem(previous, '{"value":4}');
  expect(renamedKey(localStorage, previous, next)).toBe(next);
  expect(localStorage.getItem(next)).toBe(localStorage.getItem(previous));
  expect(localStorage.getItem(previous)).toBe('{"value":4}');
});

it('uses the new key on a fresh profile without making a record', () => {
  expect(renamedKey(localStorage, previous, next)).toBe(next);
  expect(localStorage.length).toBe(0);
});

it('keeps using the original on interrupted or refused copy', () => {
  localStorage.setItem(previous, 'old');
  const refused = {
    getItem: (key: string) => localStorage.getItem(key),
    setItem: () => {
      throw new Error('quota');
    },
  };
  expect(renamedKey(refused, previous, next)).toBe(previous);
  expect(localStorage.getItem(previous)).toBe('old');
  expect(renamedKey(localStorage, previous, next)).toBe(next);
  expect(localStorage.getItem(next)).toBe('old');
});

it('a subsequent opener uses the new value and never recopies stale data', () => {
  localStorage.setItem(previous, 'old');
  expect(renamedKey(localStorage, previous, next)).toBe(next);
  localStorage.setItem(next, 'updated');
  expect(renamedKey(localStorage, previous, next)).toBe(next);
  expect(localStorage.getItem(next)).toBe('updated');
  expect(localStorage.getItem(previous)).toBe('old');
});
