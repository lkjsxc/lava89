// A narrow tile whose tabs would be cramped shows each tab as its mark instead of its title (owner, Post 258380,
// 2026-12-14): `.pane.marks`, drawn by tab-controls.css. The choice is arithmetic on the bar's room and the number of
// tabs, never on how the tabs measure in either look, so switching cannot make it switch back.

/** A tile narrower than this is narrow: a column of tabs becomes a 44px rail (strip.ts), a cramped row shows marks. */
export const RAIL_PX = 520;
/** The narrowest a titled tab gets before it reads as cramped: a few characters and its close button. */
export const TAB_MIN_PX = 88;
const FOCUS_MIN_PX = 18; // `.tile-focus` keeps this much room at the bar's end (ui.css)
const GAP_PX = 2; // `.strip` and `.tabrow` gaps

let labelMin = TAB_MIN_PX;
const bars = new Set<HTMLElement>(); // bound: the tile bars of the layout on screen, emptied by forgetFits
const sizes = new ResizeObserver((entries) => {
  for (const e of entries) decide(e.target as HTMLElement);
});

/** Whether `count` tabs get less than `min` px each from `room` px of a tile `tile` px wide. Only a tile narrower
 * than RAIL_PX (the vertical rail's threshold, one notion of a narrow tile) gives up titles: a wider tile keeps
 * them readable and scrolls its row instead, as every tile did before. */
export function wantsMarks(tile: number, room: number, count: number, min: number): boolean {
  if (tile >= RAIL_PX || count < 2) return false;
  return (room - GAP_PX * (count - 1)) / count < min;
}

function decide(bar: HTMLElement): void {
  const pane = bar.parentElement;
  const row = bar.querySelector<HTMLElement>(':scope > .tabrow');
  if (!pane || !row) return;
  // A column of tabs has its own rail, and an upright folded strip reads downwards: neither is a row of titles.
  if (pane.classList.contains('vtabs') || pane.classList.contains('upright')) {
    pane.classList.remove('marks');
    return;
  }
  // In the bar's own px, inside its zoom (the interface and tab bar scales), where the tab width setting applies;
  // client and offset sizes are in those px in Chromium and WebKit alike.
  const style = getComputedStyle(bar);
  let room = bar.clientWidth;
  room -= Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
  for (const el of bar.children)
    if (el !== row && el instanceof HTMLElement && el.offsetWidth)
      room -= (el.classList.contains('tile-focus') ? FOCUS_MIN_PX : el.offsetWidth) + GAP_PX;
  const tile = pane.offsetWidth;
  pane.classList.toggle('marks', wantsMarks(tile, room, row.children.length, labelMin));
}

/** Decides for a tile at once, before code that measures its tabs (the scroll kept across a render). */
export function fitNow(pane: HTMLElement): void {
  const bar = pane.querySelector<HTMLElement>(':scope > .strip');
  if (bar && bars.has(bar)) decide(bar);
}

/** Watches a tile's bar from its first frame (a ResizeObserver reports before paint). */
export function fitTabs(bar: HTMLElement): void {
  bars.add(bar);
  sizes.observe(bar);
}

export function forgetFits(): void {
  bars.clear();
  sizes.disconnect();
}

/** The tab width setting changed: a set width narrower than TAB_MIN_PX is the reader's own idea of readable. */
export function setTabLabelMin(tabWidth: number): void {
  const next = tabWidth ? Math.min(tabWidth, TAB_MIN_PX) : TAB_MIN_PX;
  if (next === labelMin) return;
  labelMin = next;
  for (const bar of bars) if (bar.isConnected) decide(bar);
}
