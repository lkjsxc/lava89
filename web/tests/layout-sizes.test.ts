import { describe, expect, it, vi } from 'vitest';
import * as L from '../src/wm/layout.ts';
import { createLayoutGesture } from '../src/wm/layout-gesture.ts';
import { parseLayout } from '../src/wm/layout-parse.ts';
import { resizePair, startResize } from '../src/wm/resize.ts';
import { zoneAt } from '../src/wm/tab-drag.ts';

const a = L.pane(['a', 'b', 'c']);
const b = L.pane(['d']);
const c = L.pane(['e']);
const d = L.pane(['f']);
const e = L.pane(['g']);
const inner = L.split('row', [c, d], [0.345678912345, 0.654321087655]);
const column = L.split('col', [inner, e], [0.3, 0.7]);
const nested = L.split(
  'row',
  [a, { ...b, zoom: 'min' }, column],
  [0.313579246813, 0.2, 0.486420753187],
);

describe('split size weights', () => {
  it('no motion, clamped motion or stale split commits do not change layout', () => {
    expect(resizePair(nested.sizes, 0, 2, 250, 400, 0)).toBe(nested.sizes);
    expect(resizePair(nested.sizes, 0, 2, 40, 400, -10)).toBe(nested.sizes);
    expect(L.resize(nested, nested, nested.sizes)).toBe(nested);
    expect(L.resize(nested, { ...nested }, [0.2, 0.2, 0.6])).toBe(nested);
    expect(L.resize(nested, nested, [0, 0.2, 0.8])).toBe(nested);
  });
  it('a narrow pair moves in the requested direction and never becomes negative', () => {
    const sizes = [0.345678912345, 0.654321087655];
    const next = resizePair(sizes, 0, 1, 63.15625, 119.546875, 12);
    expect(next[0]).toBeGreaterThan(sizes[0]!);
    expect(next[0]! + next[1]!).toBeCloseTo(1, 15);
    const extreme = resizePair(sizes, 0, 1, 63.15625, 119.546875, 999);
    expect(extreme[1]).toBeGreaterThan(0);
    expect(extreme[0]).toBeGreaterThan(next[0]!);
  });
  // A release within SLIP_PX of the shown point keeps the shown sizes; a farther release point decides.
  it.each([
    ['commits a release position beyond a slip', 260, [0.52, 0.48]],
    ['keeps the shown sizes when the release only slips back', 238, [0.49, 0.51]],
  ] as const)('paints the latest movement once per frame and %s', (_, release, sizes) => {
    const handle = document.createElement('div');
    const left = document.createElement('div');
    const right = document.createElement('div');
    left.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300);
    right.getBoundingClientRect = () => new DOMRect(205, 0, 300, 300);
    left.style.flexGrow = '0.4';
    right.style.flexGrow = '0.6';
    handle.setPointerCapture = vi.fn();
    const gesture = createLayoutGesture();
    const commit = vi.fn();
    const split = L.split('row', [a, b], [0.4, 0.6]);
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const send = (target: EventTarget, type: string, clientX: number) =>
      target.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX }));
    handle.addEventListener('pointerdown', (event) =>
      startResize(event, split, 0, [left, right], gesture, commit),
    );
    document.body.append(handle);
    try {
      send(handle, 'pointerdown', 200);
      send(handle, 'pointermove', 215);
      send(handle, 'pointermove', 230);
      send(handle, 'pointermove', 245);
      expect(left.style.flexGrow).toBe('0.4');
      expect(frames.size).toBe(1);
      const paint = frames.get(1);
      frames.delete(1);
      paint?.(16);
      expect(Number(left.style.flexGrow)).toBeCloseTo(0.49, 12);
      send(handle, 'pointermove', release - 10);
      send(window, 'pointerup', release);
      expect(frames.size).toBe(0);
      expect(Number(left.style.flexGrow)).toBeCloseTo(sizes[0], 12);
      expect(commit).toHaveBeenCalledOnce();
      const [committed] = commit.mock.calls[0] ?? [];
      expect(committed[0]).toBeCloseTo(sizes[0], 12);
      expect(committed[1]).toBeCloseTo(sizes[1], 12);
    } finally {
      gesture.cancel();
      handle.remove();
      vi.unstubAllGlobals();
    }
  });
  it('preserves folded and unrelated weights exactly, including ancestor splits', () => {
    const first = L.resize(
      nested,
      nested,
      resizePair(nested.sizes, 0, 2, 400, 620, 80),
    ) as L.SplitNode;
    expect(first.sizes[1]).toBe(nested.sizes[1]);
    expect(first.children).toBe(nested.children);
    const second = L.resize(
      first,
      inner,
      resizePair(inner.sizes, 0, 1, 100, 190, 35),
    ) as L.SplitNode;
    expect(second.sizes).toBe(first.sizes);
    const branch = second.children[2] as L.SplitNode;
    expect(branch.sizes).toBe(column.sizes);
    expect(branch.children[1]).toBe(e);
    expect(branch.children[0]).not.toBe(inner);
    let parsed: L.LayoutNode | null = second;
    for (let i = 0; i < 10; i++) {
      parsed = parseLayout(JSON.parse(JSON.stringify(parsed)));
      expect(parsed).toEqual(second);
    }
  });
});

describe('split and move structure', () => {
  it('right then down preserve the alternating directions and intended tab order', () => {
    const right = L.moveView(nested, 'c', a.id, 'right') as L.SplitNode;
    expect(right.dir).toBe('row');
    expect(right.children.slice(0, 2).map(L.views)).toEqual([['a', 'b'], ['c']]);
    expect(right.children[2]).toEqual(nested.children[1]);
    expect(right.children[3]).toEqual(column);
    const down = L.moveView(right, 'b', a.id, 'bottom') as L.SplitNode;
    expect(down.sizes).toEqual(right.sizes);
    expect(down.children[0]).toMatchObject({ type: 'split', dir: 'col', sizes: [0.5, 0.5] });
    expect(L.views(down.children[0]!)).toEqual(['a', 'b']);
    expect(parseLayout(JSON.parse(JSON.stringify(down)))).toEqual(down);
  });
  it('moves the last tab to an edge and collapses the vacated split', () => {
    const root = L.split('row', [L.split('col', [a, b], [0.8, 0.2]), column], [0.4, 0.6]);
    const next = L.moveView(root, 'd', e.id, 'top') as L.SplitNode;
    expect(next.sizes).toEqual(root.sizes);
    expect(next.children[0]).toEqual(a);
    const target = next.children[1] as L.SplitNode;
    expect(target.children.map(L.views)).toEqual([['e', 'f'], ['d'], ['g']]);
    expect(target.dir).toBe('col');
    const closed = L.removeView(next, 'd') as L.SplitNode;
    expect((closed.children[1] as L.SplitNode).children.map(L.views)).toEqual([['e', 'f'], ['g']]);
  });
  it('moving the last open tab into a folded sibling does not unfold other siblings', () => {
    const root = L.split('row', [{ ...a, zoom: 'min' }, { ...b, zoom: 'min' }, c], [0.3, 0.3, 0.4]);
    const moved = L.moveView(root, 'e', b.id, 'center');
    expect(L.panes(moved).map((p) => [p.tabs, p.zoom])).toEqual([
      [a.tabs, 'min'],
      [['d', 'e'], undefined],
    ]);
  });
  it('the top edge is reachable in a short body and vertical-tab body', () => {
    expect(zoneAt(new DOMRect(0, 42, 350, 50), 175, 44)).toBe('top');
    expect(zoneAt(new DOMRect(50, 0, 200, 400), 150, 2)).toBe('top');
  });
});
