import { afterEach, expect, it, vi } from 'vitest';
import { applyOps } from '../src/engine/ops.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { note } from './public-snapshots-support.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
});

function fixture() {
  const f = vaultEnv();
  let dated = false;
  const rows = createRowList(f.el, f.env, () => dated);
  cleanup.push(f.dispose, rows.dispose);
  const values = Array.from({ length: 32 }, (_, index) => ({
    ...note((index + 1).toString(16).padStart(64, '0')),
    author: { ...note().author, picture: undefined },
  }));
  let bodyReads = 0;
  const original = values[0]!;
  const segments = original.segments;
  Object.defineProperty(original, 'segments', {
    enumerable: true,
    get: () => {
      bodyReads++;
      return segments;
    },
  });
  rows.draw(values);
  bodyReads = 0;
  return {
    ...f,
    rows,
    values,
    original,
    reads: () => bodyReads,
    dates: () => {
      dated = true;
    },
  };
}

it('does not reread retained note bodies when another row is inserted or updated', () => {
  const f = fixture();
  const node = f.rows.node(f.original.key);
  const inserted = { ...note('a'.repeat(64)), author: f.original.author };
  const next = applyOps(f.values, [{ op: 'insert', before: null, rows: [inserted] }]);
  f.rows.draw(next);
  expect(f.reads()).toBe(0);
  expect(f.rows.node(f.original.key)).toBe(node);
  const changed = { ...inserted, segments: [{ k: 'text' as const, text: 'Updated body' }] };
  f.rows.draw(applyOps(next, [{ op: 'update', row: changed }]));
  expect(f.reads()).toBe(0);
  expect(f.rows.node(changed.key)?.textContent).toContain('Updated body');
  expect(f.rows.node(f.original.key)).toBe(node);
});

it('rebuilds the same immutable rows after an explicit presentation invalidation', () => {
  const f = fixture();
  const previous = f.rows.node(f.original.key);
  f.rows.clear();
  f.rows.draw(f.values);
  expect(f.reads()).toBeGreaterThan(0);
  expect(f.rows.node(f.original.key)).not.toBe(previous);
});

it('checks date presentation again when the context changes but row identity does not', () => {
  const f = fixture();
  const priorTime = f.rows.node(f.original.key)?.querySelector('time')?.textContent;
  f.dates();
  f.rows.draw(f.values);
  expect(f.reads()).toBeGreaterThan(0);
  expect(f.rows.node(f.original.key)?.querySelector('time')?.textContent).not.toBe(priorTime);
});

it('reads viewport capability once before drawing multiple rows with reference cards', () => {
  const f = fixture();
  const height = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
  f.rows.draw(f.values.map((row) => ({ ...row, quotes: [{ id: row.id, state: 'loading' }] })));
  expect(height).toHaveBeenCalledTimes(1);
  expect(f.el.querySelectorAll('[data-ref-slot]')).toHaveLength(f.values.length);
});
