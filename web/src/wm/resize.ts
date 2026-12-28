// Pointer-driven split resize. Mutate only the two open cells live, then commit their model weights
// on release. CSSOM serializes flex-grow with limited precision; it is not the layout's source of truth.

import { type LayoutNode, resize, resizePair, type SplitNode } from 'lava89-tiles';
import { type LayoutGesture, SLIP_PX } from './layout-gesture.ts';
import { followPointer } from './pointer-grab.ts';

/** The tree with the weights of a drag, on the split as it stands now: a redraw while the divider was held (a tab
 * opened, a title arrived) makes new nodes, and the release must still land. A split with other tiles by then keeps its own. */
export function resized(root: LayoutNode, drawn: SplitNode, sizes: readonly number[]): LayoutNode {
  const find = (n: LayoutNode): SplitNode | undefined => {
    if (n.type === 'pane') return;
    if (n.id === drawn.id) return n;
    for (const child of n.children) {
      const found = find(child);
      if (found) return found;
    }
    return;
  };
  const now = find(root);
  const same =
    now?.children.length === drawn.children.length &&
    now.children.every((c, i) => c.id === drawn.children[i]?.id);
  return now && same ? resize(root, now, sizes) : root;
}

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
  let unfollow: (() => void) | undefined;
  const paint = (): void => {
    if (next === painted || !share) return;
    painted = next;
    sizes = resizePair(split.sizes, ai, bi, startA, startB, next - start);
    a.style.flexGrow = sizes === split.sizes ? styleA : String((sizes[ai] ?? 0) / share);
    b.style.flexGrow = sizes === split.sizes ? styleB : String((sizes[bi] ?? 0) / share);
  };
  const move = (ev: PointerEvent): void => {
    next = coord(ev);
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      paint();
      shown = true;
    });
  };
  const stop = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    unfollow?.();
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
  handle.classList.add('active');
  const finish = (): void => {
    stop();
    if (sizes !== split.sizes) commit(sizes);
  };
  unfollow = followPointer(e, handle, {
    move,
    release(ev) {
      const at = coord(ev);
      // A release that only slipped (SLIP_PX) commits the sizes on screen.
      if (!shown || Math.abs(at - painted) > SLIP_PX) {
        next = at;
        paint();
      }
      finish();
    },
    missed: finish,
    cancel,
  });
}
