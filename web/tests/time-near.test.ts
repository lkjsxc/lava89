import { expect, it } from 'vitest';
import { drawnKey, nearPlace } from '../src/views/time-near.ts';

const rows = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key }));
const at = (known: string[]) => (key: string) => (known.includes(key) ? key : undefined);

it('uses the row itself, else the nearest counted row, older first', () => {
  expect(nearPlace(rows, 'c', at(['c', 'b', 'd']))).toBe('c');
  expect(nearPlace(rows, 'c', at(['b', 'd']))).toBe('d');
  expect(nearPlace(rows, 'c', at(['a']))).toBe('a');
  // Rows loaded below the counted ones (older history) stand at the oldest counted row.
  expect(nearPlace(rows, 'e', at(['a', 'b']))).toBe('b');
});

it('says nothing without a counted row or a known key', () => {
  expect(nearPlace(rows, 'c', at([]))).toBeUndefined();
  expect(nearPlace(rows, 'z', at(['a']))).toBeUndefined();
  expect(nearPlace(rows, undefined, at(['a']))).toBeUndefined();
});

// Positions in list order, newest first. A timeline draws no row for a note the reader muted, but the engine still
// counts it, so a day's newest counted note can be one the list never drew (Home's `]` at local 03:45 in the mock).
const dec = Date.UTC(2026, 11);
const counted = ['a', 'b', 'c', 'd', 'e'].map((key, offset) => ({ key, month: dec, offset }));
const drew = (keys: string[]) => (key: string) => keys.includes(key);

it('lands a counted place on its own row, else the next older row drawn', () => {
  expect(drawnKey(counted, { month: dec, offset: 1 }, drew(['a', 'b', 'c']))).toBe('b');
  expect(drawnKey(counted, { month: dec, offset: 1 }, drew(['a', 'd']))).toBe('d');
});

it('needs the window to load when nothing at or older than the place is drawn', () => {
  expect(drawnKey(counted, { month: dec, offset: 3 }, drew(['a', 'b']))).toBeUndefined();
  expect(drawnKey(counted, { month: dec, offset: 9 }, drew(['a']))).toBeUndefined();
});
