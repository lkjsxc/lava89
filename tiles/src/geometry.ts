import type { Zone } from './layout.js';

type Rect = { left: number; top: number; width: number; height: number };
type RowTab = { left: number; width: number; right: number };
type ColumnTab = { top: number; height: number; bottom: number };

export function zoneAt(r: Rect, x: number, y: number): Zone {
  const fx = (x - r.left) / r.width;
  const fy = (y - r.top) / r.height;
  const edges: [Zone, number][] = [
    ['left', fx],
    ['right', 1 - fx],
    ['top', fy],
    ['bottom', 1 - fy],
  ];
  const [zone, dist] = edges.reduce((m, c) => (c[1] < m[1] ? c : m));
  return dist < 0.25 ? zone : 'center';
}

export function previewRect(r: Rect, zone: Zone): [number, number, number, number] {
  const { left: x, top: y, width: w, height: hh } = r;
  if (zone === 'left') return [x, y, w / 2, hh];
  if (zone === 'right') return [x + w / 2, y, w / 2, hh];
  if (zone === 'top') return [x, y, w, hh / 2];
  if (zone === 'bottom') return [x, y + hh / 2, w, hh / 2];
  return [x, y, w, hh];
}

/** Insertion index among tab rects (strip order) for pointer x, plus the caret x position. */
export function insertAt(tabs: readonly RowTab[], x: number): [number, number] {
  const i = tabs.findIndex((r) => x < r.left + r.width / 2);
  const index = i < 0 ? tabs.length : i;
  const caret =
    index < tabs.length ? (tabs[index]?.left ?? 0) : (tabs[tabs.length - 1]?.right ?? 0);
  return [index, caret];
}

/** The same in a column of tabs: the index for pointer y, and the caret's y. */
export function insertAtColumn(tabs: readonly ColumnTab[], y: number): [number, number] {
  const i = tabs.findIndex((r) => y < r.top + r.height / 2);
  const index = i < 0 ? tabs.length : i;
  const caret =
    index < tabs.length ? (tabs[index]?.top ?? 0) : (tabs[tabs.length - 1]?.bottom ?? 0);
  return [index, caret];
}
