// A list held still at its top goes back up to what arrived, through the real feed and its reading place.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { USE_MS } from '../src/views/feed-flow.ts';
import { notificationFeed } from './feed-scroll-fixture.ts';

const BAR = 34; // the filter row above the list
let redo: ((entries: readonly unknown[]) => void)[] = [];
beforeEach(() => {
  localStorage.clear();
  redo = [];
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(done: (entries: readonly unknown[]) => void) {
        redo.push(done);
      }
      observe = () => {};
      unobserve = () => {};
      disconnect = () => {};
    },
  );
});
afterEach(() => (vi.unstubAllGlobals(), vi.useRealTimers(), localStorage.clear()));

/** The notifications tab with rows 100 px high, unless `tall` says otherwise. */
function scene() {
  const f = notificationFeed();
  const tall = new Map<string, number>();
  let scrollTop = 0;
  const high = (node: Element): number => tall.get((node as HTMLElement).dataset.key ?? '') ?? 100;
  const sum = (nodes: readonly Element[]): number => nodes.reduce((px, n) => px + high(n), 0);
  const kids = (): Element[] => [...f.list.children];
  const top = (node: Element): number =>
    BAR + sum(kids().slice(0, kids().indexOf(node))) - scrollTop + f.shift();
  Object.defineProperties(f.el, {
    scrollTop: {
      get: () => scrollTop,
      set: (value: number) => {
        if (scrollTop === value) return;
        scrollTop = value;
        setTimeout(() => f.el.dispatchEvent(new Event('scroll')), 0);
      },
    },
    clientWidth: { value: 390 },
    clientHeight: { value: 400 },
    scrollHeight: { get: () => BAR + sum(kids()) },
  });
  Object.defineProperty(f.list, 'offsetHeight', { get: () => sum(kids()) });
  f.el.getBoundingClientRect = () => new DOMRect(0, 0, 390, 400);
  f.list.animate = undefined as never; // rows land at their places at once
  const insert = f.list.insertBefore.bind(f.list);
  f.list.insertBefore = ((node: Node, before: Node | null) => {
    const done = insert(node, before);
    for (const row of kids())
      row.getBoundingClientRect = () => new DOMRect(0, top(row), 390, high(row));
    return done;
  }) as typeof f.list.insertBefore;
  const at = (n: number): number => {
    const row = kids().find((r) => (r as HTMLElement).dataset.key === `notification:${n}`);
    return row ? top(row) : Number.NaN;
  };
  const grow = (n: number, px: number): void => {
    tall.set(`notification:${n}`, px);
    for (const done of redo) done([]);
  };
  const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  return { ...f, at, grow, wait };
}

it('goes back up to a post that arrived while a finger was down', async () => {
  const s = scene();
  s.rows(20);
  await s.wait(1000);
  s.el.dispatchEvent(new Event('touchstart'));
  s.rows(21);
  expect(s.at(20)).toBe(BAR); // held under the finger
  s.el.dispatchEvent(new Event('touchend'));
  await s.wait(USE_MS + 2000);
  expect(s.at(21)).toBe(BAR);
  s.dispose();
});

it('goes back up when a post that waits above grows, as when its picture loads', async () => {
  const s = scene();
  s.rows(20);
  await s.wait(1000);
  s.el.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
  s.rows(21);
  await s.wait(200);
  s.grow(21, 300);
  await s.wait(200);
  expect(s.at(20)).toBe(BAR); // still held
  await s.wait(USE_MS + 2000);
  expect(s.at(21)).toBe(BAR);
  s.dispose();
});

it('goes back up from under a cursor, but not when the reader scrolled away', async () => {
  for (const away of [false, true]) {
    const s = scene();
    s.rows(20);
    await s.wait(1000);
    s.el.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
    s.rows(21);
    await s.wait(200);
    expect(s.at(20)).toBe(BAR);
    if (away) s.el.scrollTop = 300;
    await s.wait(USE_MS + 2000);
    expect(s.at(21)).toBe(away ? BAR - 300 : BAR);
    s.dispose();
    localStorage.clear();
  }
});
