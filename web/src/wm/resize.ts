// Pointer-driven split resize. Mutate only the two open cells live, then commit their model weights
// on release. CSSOM serializes flex-grow with limited precision; it is not the layout's source of truth.
import type { SplitNode } from './layout.ts';

const MIN_PX = 120;

/** Resize only a pair, retaining every other weight exactly (including folded siblings). */
export function resizePair(
  sizes: readonly number[],
  ai: number,
  bi: number,
  startA: number,
  startB: number,
  delta: number,
): readonly number[] {
  const a = sizes[ai] ?? 0;
  const b = sizes[bi] ?? 0;
  const pairPx = startA + startB;
  if (ai === bi || !(a > 0 && b > 0 && startA > 0 && startB > 0) || !delta) return sizes;
  // A nested split on a phone may be narrower than two minimum tiles.
  // Do not jump an already smaller tile to the minimum on its first move.
  const min = pairPx > 2 * MIN_PX ? MIN_PX : pairPx / 4;
  const movement = Math.min(
    Math.max(delta, Math.min(startA, min) - startA),
    startB - Math.min(startB, min),
  );
  if (!movement) return sizes;
  const next = a + ((a + b) * movement) / pairPx;
  const other = a + b - next;
  if (!(next > 0 && other > 0) || next === a) return sizes;
  const result = [...sizes];
  result[ai] = next;
  result[bi] = other;
  return result;
}

export function startResize(
  e: PointerEvent,
  split: SplitNode,
  index: number,
  cells: HTMLElement[],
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
  e.preventDefault();
  handle.setPointerCapture(e.pointerId);
  handle.classList.add('active');
  const axis = (el: HTMLElement): number =>
    split.dir === 'row' ? el.getBoundingClientRect().width : el.getBoundingClientRect().height;
  const coord = (ev: PointerEvent): number => (split.dir === 'row' ? ev.clientX : ev.clientY);
  const [startA, startB, start] = [axis(a), axis(b), coord(e)];
  const share = split.sizes.reduce((sum, z, i) => sum + (open(i) ? z : 0), 0);
  const [styleA, styleB] = [a.style.flexGrow, b.style.flexGrow];
  let sizes = split.sizes;
  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId || !share) return;
    sizes = resizePair(split.sizes, ai, bi, startA, startB, coord(ev) - start);
    a.style.flexGrow = sizes === split.sizes ? styleA : String((sizes[ai] ?? 0) / share);
    b.style.flexGrow = sizes === split.sizes ? styleB : String((sizes[bi] ?? 0) / share);
  };
  const finish = (ev: PointerEvent): void => {
    if (ev.pointerId !== e.pointerId) return;
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('pointercancel', finish);
    handle.removeEventListener('lostpointercapture', finish);
    handle.classList.remove('active');
    if (ev.type === 'pointerup' && handle.isConnected) {
      move(ev);
      if (sizes !== split.sizes) commit(sizes);
    } else {
      a.style.flexGrow = styleA;
      b.style.flexGrow = styleB;
    }
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('lostpointercapture', finish);
}
