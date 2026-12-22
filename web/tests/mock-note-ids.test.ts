import { expect, test } from 'vitest';
import { createWorld } from '../src/engine/mock/world.ts';

// Two fixtures with one id make the time rail place a row at the other one's day.
test('every mock note has its own id', () => {
  const { notes } = createWorld(Date.UTC(2026, 11, 22));
  const seen = new Set<string>();
  const twice = notes.filter((n) => seen.size === seen.add(n.id).size).map((n) => n.text || n.id);
  expect(twice).toEqual([]);
});
