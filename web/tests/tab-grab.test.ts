import { afterEach, expect, it, vi } from 'vitest';
import { createNewTab } from '../src/wm/new-tab.ts';
import { bindTabGrab, createTabDrag } from '../src/wm/tab-drag.ts';

const initial = { type: 'pane', id: 'reader', tabs: ['docs'], active: 'docs' } as const;
const added = { ...initial, tabs: ['docs', 'new'], active: 'new' };

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function setup() {
  const button = document.createElement('button');
  const pane = document.createElement('div');
  const layer = document.createElement('div');
  document.body.append(button, pane, layer);
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 400, 400));
  const capture = vi.fn();
  Object.defineProperty(layer, 'setPointerCapture', { value: capture });
  let panes = new Map<string, HTMLElement>([[initial.id, pane]]);
  const drag = createTabDrag(layer, () => panes);
  dispose = drag.dispose;
  const fresh = vi.fn(() => 'new');
  const set = vi.fn();
  const focus = vi.fn();
  const show = vi.fn();
  let root: import('lava89-tiles').LayoutNode = initial;
  const tab = createNewTab(drag, {
    root: () => root,
    current: () => initial,
    fresh,
    set,
    focus,
    show,
  });
  bindTabGrab(button, tab.grab, tab.open);
  const send = (at: HTMLElement, type: string, x: number, y: number, pointerId = 1) =>
    at.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, pointerId }),
    );
  return {
    set,
    focus,
    show,
    fresh,
    capture,
    layer,
    button,
    drag,
    tab,
    setRoot: (next: typeof root) => {
      root = next;
    },
    replacePane: (id: string, rect: DOMRect) => {
      const next = document.createElement('div');
      pane.replaceWith(next);
      vi.spyOn(next, 'getBoundingClientRect').mockReturnValue(rect);
      panes = new Map([[id, next]]);
    },
    press: (id = 1) => send(button, 'pointerdown', 200, 25, id),
    releaseOnButton: () => send(button, 'pointerup', 200, 25),
    move: (x = 200, y = 250, id = 1) => send(layer, 'pointermove', x, y, id),
    end: (type = 'pointerup', x = 200, y = 250, id = 1) => send(layer, type, x, y, id),
  };
}

it('holds a fresh tab visually and allocates it only on a valid drop', () => {
  const s = setup();
  s.press();
  s.move(201, 25);
  expect(s.layer.children).toHaveLength(0);
  s.move();
  expect(s.layer.querySelector('.ghost')).not.toBeNull();
  expect(s.layer.querySelector('.drop')?.hasAttribute('hidden')).toBe(false);
  expect(s.fresh).not.toHaveBeenCalled();
  s.end();
  expect(s.fresh).toHaveBeenCalledOnce();
  expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
  expect(s.show).toHaveBeenCalledExactlyOnceWith('new');
  expect(s.layer.children).toHaveLength(0);
});

it('preserves pointer clicks and keyboard or programmatic activation', () => {
  const s = setup();
  s.press();
  s.releaseOnButton();
  expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
  expect(s.focus).toHaveBeenCalledExactlyOnceWith('new', false);
  s.button.click();
  expect(s.set).toHaveBeenCalledTimes(2);
});

// Post 435328: on the owner's Mac a tab released over the place its preview showed went back. Losing the capture, the
// window's focus or a mouse "cancel" ended the grab, and the release that followed found nothing to drop.
const mousePress = (s: ReturnType<typeof setup>, x = 200, y = 25) =>
  s.button.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      buttons: 1,
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: 'mouse',
    }),
  );
const mouseMove = (s: ReturnType<typeof setup>, buttons: number, y = 250) =>
  s.layer.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      buttons,
      clientX: 200,
      clientY: y,
      pointerId: 1,
      pointerType: 'mouse',
    }),
  );
it.each(['lostpointercapture', 'pointercancel', 'blur'] as const)(
  'keeps a mouse grab through %s and drops where the button comes up',
  (reason) => {
    const s = setup();
    mousePress(s);
    mouseMove(s, 1);
    if (reason === 'blur') window.dispatchEvent(new Event('blur'));
    else s.end(reason);
    expect(s.layer.querySelector('.ghost')).not.toBeNull();
    if (reason !== 'blur') expect(s.capture).toHaveBeenCalledTimes(2); // it takes the pointer back
    s.end();
    expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
    expect(s.layer.children).toHaveLength(0);
    s.end();
    expect(s.set).toHaveBeenCalledOnce();
  },
);

it('lands what the last frame showed when the release itself was never told', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  const s = setup();
  mousePress(s);
  mouseMove(s, 1);
  vi.advanceTimersToNextFrame();
  mouseMove(s, 0, 20); // back over the bar with no button down
  expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
  expect(s.layer.children).toHaveLength(0);
});

it.each(['Escape', 'pointercancel', 'hidden', 'outside', 'dispose'] as const)(
  'cancels on %s without making a tab',
  (reason) => {
    const s = setup();
    s.press();
    s.move();
    if (reason === 'Escape') {
      const key = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      window.dispatchEvent(key);
      expect(key.defaultPrevented).toBe(true);
    } else if (reason === 'outside') s.end('pointerup', 200, 20);
    else if (reason === 'dispose') s.drag.dispose();
    else if (reason === 'hidden') {
      const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      state.mockRestore();
    } else s.end(reason);
    // A release over a valid target after a cancellation cannot turn it into a drop.
    s.end();
    expect(s.fresh).not.toHaveBeenCalled();
    expect(s.set).not.toHaveBeenCalled();
    expect(s.layer.children).toHaveLength(0);
  },
);

it('reuses a launcher added to the tile while its New tab menu was open without redrawing', () => {
  const s = setup();
  s.setRoot(added);
  s.tab.open(initial);
  expect(s.fresh).not.toHaveBeenCalled();
  expect(s.set).not.toHaveBeenCalled();
  expect(s.focus).toHaveBeenCalledExactlyOnceWith('new', false);
});

it('keeps a fresh-tab grab through redraw and resolves the new target at release', () => {
  const s = setup();
  s.press();
  s.move();
  s.replacePane(initial.id, new DOMRect(0, 50, 400, 400));
  s.drag.redraw();
  expect(s.layer.querySelector('.ghost')).not.toBeNull();
  expect(s.fresh).not.toHaveBeenCalled();
  s.end();
  expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
  expect(s.layer.children).toHaveLength(0);
});

it.each([true, false])(
  'uses current drop targets after redraw when the source remains (%s)',
  (present) => {
    const s = setup();
    const drop = vi.fn();
    s.drag.start(
      new PointerEvent('pointerdown', { pointerId: 1, clientX: 200, clientY: 75 }),
      'Docs',
      {
        source: { paneId: initial.id, present: () => present },
        onClick: vi.fn(),
        onDrop: drop,
      },
    );
    s.move();
    s.replacePane('new-target', new DOMRect(0, 50, 400, 400));
    s.drag.redraw();
    s.end();
    if (present) expect(drop).toHaveBeenCalledExactlyOnceWith('new-target', 'center');
    else expect(drop).not.toHaveBeenCalled();
    expect(s.layer.children).toHaveLength(0);
  },
);

it('ignores an additional pointer from the first press through its release', () => {
  const s = setup();
  s.press();
  s.press(2);
  expect(s.capture.mock.calls).toEqual([[1], [2]]);
  s.move(200, 250, 2);
  expect(s.layer.children).toHaveLength(0);
  s.move();
  const ghost = s.layer.querySelector<HTMLElement>('.ghost');
  const position = ghost?.style.transform;
  s.move(200, 20, 2);
  s.end('pointercancel', 200, 20, 2);
  expect(s.layer.querySelectorAll('.ghost')).toHaveLength(1);
  expect(ghost?.style.transform).toBe(position);
  expect(s.fresh).not.toHaveBeenCalled();
  s.end();
  s.end('pointerup', 200, 20, 2);
  expect(s.set).toHaveBeenCalledExactlyOnceWith(added);
  expect(s.layer.children).toHaveLength(0);
});

function pressExisting(pointerType: 'touch' | 'pen') {
  const s = setup();
  const click = vi.fn();
  const drop = vi.fn();
  s.drag.start(
    new PointerEvent('pointerdown', { pointerId: 1, pointerType, clientX: 200, clientY: 75 }),
    'Docs',
    {
      source: { paneId: initial.id, present: () => true },
      onClick: click,
      onDrop: drop,
    },
  );
  return { ...s, click, drop };
}

it('lifts after a touch hold with slight movement and clears a stationary pickup on release', () => {
  vi.useFakeTimers();
  const s = pressExisting('touch');
  s.move(206, 75);
  vi.advanceTimersByTime(399);
  expect(s.layer.children).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(s.layer.querySelector('.ghost')).not.toBeNull();
  s.end('pointerup', 206, 75);
  expect(s.layer.children).toHaveLength(0);
  expect(s.click).not.toHaveBeenCalled();
  expect(s.drop).not.toHaveBeenCalled();
});

it('abandons pickup as soon as a touch moves out of the hold radius', () => {
  vi.useFakeTimers();
  const s = pressExisting('touch');
  s.move(208, 75);
  s.move(200, 75);
  vi.advanceTimersByTime(500);
  s.end('pointerup', 200, 75);
  expect(s.layer.children).toHaveLength(0);
  expect(s.click).not.toHaveBeenCalled();
  expect(s.drop).not.toHaveBeenCalled();
});

it('starts a pen drag after movement without waiting for a hold', () => {
  const s = pressExisting('pen');
  s.move();
  expect(s.layer.querySelector('.ghost')).not.toBeNull();
  s.end();
  expect(s.drop).toHaveBeenCalledExactlyOnceWith(initial.id, 'center');
});
