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
