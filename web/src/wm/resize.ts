// Pointer-driven split resize. Mutate only the two open cells live, then commit their model weights
// on release. CSSOM serializes flex-grow with limited precision; it is not the layout's source of truth.

import { resizePair, type SplitNode } from 'lava89-tiles';
import { type LayoutGesture, SLIP_PX } from './layout-gesture.ts';

export function startResize(
  e: PointerEvent,
  split: SplitNode,
  index: number,
  cells: HTMLElement[],
  gesture: LayoutGesture,
  commit: (sizes: readonly number[]) => void,
): void {
  const handle = e.currentTarget as HTMLElement;
  const open = (i: number): boolean => !cells[i]?.classList.contains('min');
  let ai = index;
  let bi = index + 1;
  while (ai > 0 && !open(ai)) ai--;
  while (bi < cells.length - 1 && !open(bi)) bi++;
  const a = open(ai) ? cells[ai] : undefined;
  const b = open(bi) ? cells[bi] : undefined;
  if (!a || !b || e.button !== 0) return;
  const axis = (el: HTMLElement): number =>
    split.dir === 'row' ? el.getBoundingClientRect().width : el.getBoundingClientRect().height;
  const coord = (ev: PointerEvent): number => (split.dir === 'row' ? ev.clientX : ev.clientY);
  const [startA, startB, start] = [axis(a), axis(b), coord(e)];
  const share = split.sizes.reduce((sum, z, i) => sum + (open(i) ? z : 0), 0);
  const [styleA, styleB] = [a.style.flexGrow, b.style.flexGrow];
  let sizes = split.sizes;
  let frame: number | undefined;
  let next = start;
  let painted = start;
  let shown = false;
  const paint = (): void => {
    if (next === painted || !share) return;
    painted = next;
    sizes = resizePair(split.sizes, ai, bi, startA, startB, next - start);
    a.style.flexGrow = sizes === split.sizes ? styleA : String((sizes[ai] ?? 0) / share);
    b.style.flexGrow = sizes === split.sizes ? styleB : String((sizes[bi] ?? 0) / share);
  };
  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId) return;
    next = coord(ev);
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      paint();
      shown = true;
    });
  };
  const events = new AbortController();
  const stop = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    events.abort();
    handle.classList.remove('active');
    release?.();
  };
  const cancel = (): void => {
    a.style.flexGrow = styleA;
    b.style.flexGrow = styleB;
    stop();
  };
  const release = gesture.begin('resize', cancel);
  if (!release) return;
  e.preventDefault();
  handle.setPointerCapture(e.pointerId);
  handle.classList.add('active');
  const finish = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId) return;
    if (ev.type !== 'pointerup' || !handle.isConnected) return cancel();
    const at = coord(ev);
    // A release that only slipped (SLIP_PX) commits the sizes on screen.
    if (!shown || Math.abs(at - painted) > SLIP_PX) {
      next = at;
      paint();
    }
    stop();
    if (sizes !== split.sizes) commit(sizes);
  };
  const listen = { signal: events.signal };
  handle.addEventListener('pointermove', move, listen);
  // Capture loss may target the document when a local redraw detached the handle.
  const capture = { ...listen, capture: true };
  window.addEventListener('pointerup', finish, capture);
  window.addEventListener('pointercancel', finish, capture);
  window.addEventListener('lostpointercapture', finish, capture);
  window.addEventListener('blur', cancel, listen);
}
