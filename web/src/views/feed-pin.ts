// The edge the screen holds while rows change under it (feed-place.ts). The place is the first row on screen, but
// holding its top lets a late card, quote or picture inside that row push what is read below it. The pin is the
// edge nearest the top of the tile: that row's top or the next row's top. When the first row fills the screen (a long
// note with many quotes), the bottom of one of its quote slots may be nearer: a slot is held by its bottom, so a card
// that arrives in it grows upward, away from what is read below.
export type Pin = { readonly key: string; readonly off: number; readonly slot?: string };
type Seen = { readonly key: string; readonly top: number };

export function nearestEdge(
  first: Seen | undefined,
  next: Seen | undefined,
  node: (key: string) => HTMLElement | undefined,
  top: number,
  height: number,
): Pin | undefined {
  if (!first) return undefined;
  const pin: Pin = { key: first.key, off: first.top };
  if (next && next.top < height)
    return next.top < -first.top ? { key: next.key, off: next.top } : pin;
  if (first.top >= 0) return pin;
  let near = pin;
  // Quote slots keep their identity across redraws of their row (reference-slot.ts).
  for (const slot of node(first.key)?.querySelectorAll<HTMLElement>('[data-ref-slot]') ?? []) {
    const rect = slot.getBoundingClientRect();
    const off = rect.bottom - top;
    if (rect.height > 0 && rect.bottom > top && Math.abs(off) < Math.abs(near.off))
      near = { key: first.key, off, slot: slot.dataset.refSlot };
  }
  return near;
}

/** The pinned element now, if it is still drawn. */
export function pinned(
  pin: Pin,
  node: (key: string) => HTMLElement | undefined,
): HTMLElement | undefined {
  const row = node(pin.key);
  if (!row?.isConnected || pin.slot === undefined) return row?.isConnected ? row : undefined;
  return [...row.querySelectorAll<HTMLElement>('[data-ref-slot]')].find(
    (el) => el.dataset.refSlot === pin.slot,
  );
}
