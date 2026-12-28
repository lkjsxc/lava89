// Where the notices over the workspace stand: at the foot of the tile the reader acted in, and never on a composer's
// buttons or its line about delivery (owner Post 437836).
const GAP = 8;

/** The parts of an open composer that must stay readable and pressable: its button row and the lines under it. */
const CONTROLS = '.cbar, .compose > .cresult';

/** Lifts `box` above the composer controls it would cover. Returns the controls, so that a caller whose notice stays
 * can watch them grow. */
export function keepClear(box: HTMLElement, stage: ParentNode | null): readonly HTMLElement[] {
  box.style.translate = '';
  const at = box.getBoundingClientRect();
  if (!stage || !at.height) return [];
  const controls = [...stage.querySelectorAll<HTMLElement>(CONTROLS)];
  const rects = controls
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.left < at.right && r.right > at.left)
    .sort((a, b) => b.bottom - a.bottom); // from the lowest up: a lift can meet the next one
  let foot = at.bottom;
  for (const r of rects) if (r.top < foot + GAP && r.bottom > foot - at.height) foot = r.top - GAP;
  if (foot < at.bottom) box.style.translate = `0 ${Math.round(foot - at.bottom)}px`;
  return controls;
}
