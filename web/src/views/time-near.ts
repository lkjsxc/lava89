// Where the reading place is on the rail when the row at the top has no position yet: rows the engine has not counted
// (older history just loaded, or live notes, while the index rebuilds). The nearest counted row in list order stands
// in, older rows first, so the grip stays beside the reader instead of falling to the top. Pure and tested.
export function nearPlace<P>(
  rows: readonly { readonly key: string }[],
  key: string | undefined,
  at: (key: string) => P | undefined,
): P | undefined {
  if (key === undefined) return;
  const own = at(key);
  if (own) return own;
  const i = rows.findIndex((r) => r.key === key);
  if (i < 0) return;
  for (let d = 1; d < rows.length; d++) {
    const older = rows[i + d];
    const found = (older && at(older.key)) || (i - d >= 0 ? at(rows[i - d]?.key ?? '') : undefined);
    if (found) return found;
    if (i + d >= rows.length && i - d < 0) return;
  }
}

/** The key of the row drawn for a counted place: its own row, else the next older row the list draws. A timeline
 * skips the reader's muted notes without a placeholder (docs/design.md "Muted notes") while the engine still counts
 * them, so a day's newest counted note may have no row. Undefined when nothing at or older than the place is drawn in
 * these positions: the window must load around the place. Positions run in list order. */
export function drawnKey(
  positions: readonly { readonly key: string; readonly month: number; readonly offset: number }[],
  place: { readonly month: number; readonly offset: number },
  drawn: (key: string) => boolean,
): string | undefined {
  const i = positions.findIndex((r) => r.month === place.month && r.offset === place.offset);
  if (i < 0) return;
  for (let j = i; j < positions.length; j++) if (drawn(positions[j]!.key)) return positions[j]!.key;
}
