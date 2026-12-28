import * as L from 'lava89-tiles';
import { describe, expect, it, vi } from 'vitest';
import { createLayoutGesture } from '../src/wm/layout-gesture.ts';
import { resized, startResize } from '../src/wm/resize.ts';

const a = L.pane(['a', 'b', 'c']);
const b = L.pane(['d']);

describe('split size weights', () => {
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
});

it.each(['lostpointercapture', 'pointercancel', 'blur', 'detached'] as const)(
  'commits a divider released after %s',
  (reason) => {
    const handle = document.createElement('div');
    const [left, right] = [document.createElement('div'), document.createElement('div')];
    left.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300);
    right.getBoundingClientRect = () => new DOMRect(205, 0, 300, 300);
    handle.setPointerCapture = vi.fn();
    const commit = vi.fn();
    const split = L.split('row', [a, b], [0.4, 0.6]);
    const send = (target: EventTarget, type: string, clientX: number) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', buttons: 1, clientX }),
      );
    handle.addEventListener('pointerdown', (event) =>
      startResize(event, split, 0, [left, right], createLayoutGesture(), commit),
    );
    document.body.append(handle);
    send(handle, 'pointerdown', 200);
    send(handle, 'pointermove', 250);
    if (reason === 'detached') handle.remove();
    else send(reason === 'blur' ? window : handle, reason, 0);
    expect(commit).not.toHaveBeenCalled();
    send(window, 'pointerup', 250);
    expect(commit).toHaveBeenCalledOnce();
    expect(commit.mock.calls[0]?.[0][0]).toBeCloseTo(0.5, 12);
    handle.remove();
  },
);

it('puts the weights of a drag on the split as it stands after a redraw, and only on the same tiles', () => {
  const drawn = L.split('row', [a, b], [0.4, 0.6]);
  const now = { ...drawn, children: [L.pane(['a', 'new']), b] };
  now.children[0] = { ...a, tabs: [...a.tabs, 'new'] };
  expect(resized(now, drawn, [0.5, 0.5])).toMatchObject({
    sizes: [0.5, 0.5],
    children: now.children,
  });
  const other = { ...drawn, children: [b, a] };
  expect(resized(other, drawn, [0.5, 0.5])).toBe(other);
});
