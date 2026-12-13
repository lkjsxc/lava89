// A quick tab flick toward a tile edge can carry its release past every tile (the bar, a divider, past the
// window's edge) in the frame after the preview showed the drop. The drop the reader saw must land.
import { afterEach, expect, it, vi } from 'vitest';
import type { Zone } from '../src/wm/layout.ts';
import { createTabDrag } from '../src/wm/tab-drag.ts';

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout'] });
  const layer = document.createElement('div');
  Object.defineProperty(layer, 'setPointerCapture', { value: vi.fn() });
  const tile = (left: number) => {
    const el = document.createElement('div');
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 40, 400, 400));
    return el;
  };
  const panes = new Map([
    ['a', tile(0)],
    ['b', tile(405)], // a 5px divider at 400-405, the bar above y=40, the window's edge at x=805
  ]);
  document.body.append(layer, ...panes.values());
  const drag = createTabDrag(layer, () => panes);
  dispose = drag.dispose;
  const onDrop = vi.fn<(paneId: string, zone: Zone, index?: number) => void>();
  const send = (type: string, x: number, y: number) =>
    window.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, pointerId: 1 }),
    );
  const press = (x: number, y: number) => {
    drag.start(
      new PointerEvent('pointerdown', { button: 0, clientX: x, clientY: y, pointerId: 1 }),
      'Docs',
      {
        source: { paneId: 'a', present: () => true },
        onClick: vi.fn(),
        onDrop,
        moves: (paneId, zone) => !(paneId === 'a' && zone === 'center'),
      },
    );
  };
  /** One painted frame showing the pointer where it is. */
  const frame = () => vi.advanceTimersToNextFrame();
  return { send, press, frame, onDrop };
}

it('lands a flick carried past the window edge on the drop its last frame showed', () => {
  const { send, press, frame, onDrop } = setup();
  press(100, 60);
  send('pointermove', 500, 240);
  frame();
  send('pointermove', 790, 240); // b's right edge: the preview shows a split there
  frame();
  // The last move and the release come in the same frame, past the window's edge.
  send('pointermove', 840, 240);
  send('pointerup', 840, 240);
  expect(onDrop).toHaveBeenCalledOnce();
  expect(onDrop).toHaveBeenCalledWith('b', 'right');
});

it('lands a flick carried into the bar on the drop its last frame showed', () => {
  const { send, press, frame, onDrop } = setup();
  press(100, 60);
  send('pointermove', 600, 60); // the top edge of b
  frame();
  send('pointermove', 600, 20);
  send('pointerup', 600, 20);
  expect(onDrop).toHaveBeenCalledWith('b', 'top');
});

it('drops nothing once a frame has shown the pointer off every tile', () => {
  const { send, press, frame, onDrop } = setup();
  press(100, 60);
  send('pointermove', 790, 240);
  frame();
  send('pointermove', 840, 240);
  frame(); // the preview is gone: the reader sees no drop
  send('pointerup', 840, 240);
  expect(onDrop).not.toHaveBeenCalled();
});

it('still lets a far release on a tile decide', () => {
  const { send, press, frame, onDrop } = setup();
  press(100, 60);
  send('pointermove', 790, 240);
  frame();
  send('pointermove', 600, 240);
  send('pointerup', 600, 240);
  expect(onDrop).toHaveBeenCalledWith('b', 'center');
});
