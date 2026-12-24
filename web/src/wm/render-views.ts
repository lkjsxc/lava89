import type { LayoutNode } from 'lava89-tiles';
import { panes } from 'lava89-tiles';
import { kindOf } from '../views/registry.ts';
import { closeXFrames } from '../views/x-frame.ts';
import type { OwnViews } from './own-views.ts';
import type { Rendered } from './render.ts';
import { keepStrips } from './strip.ts';

// The pane body is the browsing-context owner. A routine tab change replaces
// its strip, never the body or any of its retained napplets.
// Classes the live pane gains after a render: the current tile (touch.ts) and what its bar observers decide,
// marks for a cramped row (tab-fit.ts) and the vertical rail (strip.ts). They are not a change of shape.
const LIVE = new Set(['cur', 'marks', 'rail']);
const shapeClass = (el: HTMLElement): string =>
  Array.from(el.classList)
    .filter((c) => !LIVE.has(c))
    .join(' ');

function sameShape(old: HTMLElement, next: HTMLElement): boolean {
  if (old.dataset.pane !== next.dataset.pane || old.dataset.split !== next.dataset.split)
    return false;
  if (shapeClass(old) !== shapeClass(next)) return false;
  if (old.style.cssText !== next.style.cssText) return false;
  if (old.dataset.pane) return true;
  return (
    old.children.length === next.children.length &&
    Array.from(old.children).every((child, i) =>
      sameShape(child as HTMLElement, next.children[i] as HTMLElement),
    )
  );
}

function reuse(old: Rendered, next: Rendered): Rendered {
  // Each handle closes over its render's immutable split. Keep the iframe ancestors,
  // but install the current handles so a later release commits to the live tree.
  next.handles.forEach((handle, i) => old.handles[i]?.replaceWith(handle));
  for (const [id, pane] of next.panes) {
    const before = old.panes.get(id);
    if (!before) continue;
    before.firstElementChild?.replaceWith(pane.firstElementChild as HTMLElement);
    const body = before.querySelector<HTMLElement>(':scope > .body');
    const active = pane.querySelector<HTMLElement>(':scope > .body')?.dataset.view;
    if (body && active) {
      body.dataset.view = active;
      next.bodies.set(active, body);
    }
    next.panes.set(id, before);
  }
  next.el = old.el;
  return next;
}

export function placeViews(
  host: HTMLElement,
  root: LayoutNode,
  own: OwnViews,
  previous: Rendered | undefined,
  next: Rendered,
): void {
  const strips = keepStrips(previous?.panes ?? new Map());
  const active = new Set(next.bodies.keys());
  // Collect only mounted napplets, before changing any ancestor.
  const kept = new Map<string, HTMLElement>();
  for (const pane of panes(root))
    for (const tab of pane.tabs)
      if (kindOf(tab) === 'napplet') {
        const el = own.mounted(tab);
        if (el) kept.set(tab, el);
      }
  if (previous && sameShape(previous.el, next.el)) reuse(previous, next);
  else host.append(next.el);

  // An actual layout restructure can move a pane. Where available use the
  // browser's state-preserving move; ordinary tab changes never move frames.
  const place = (el: HTMLElement, body: HTMLElement): void => {
    if (el.parentElement === body) return;
    if (el.isConnected && body.moveBefore) body.moveBefore(el, null);
    else body.append(el);
  };
  let parking = host.querySelector<HTMLElement>(':scope > [data-napplet-parking]');
  for (const pane of panes(root)) {
    const body = next.bodies.get(pane.active);
    for (const tab of pane.tabs) {
      const el = kept.get(tab);
      if (!el || active.has(tab)) continue;
      el.hidden = true;
      if (!body && !parking) {
        parking = document.createElement('div');
        parking.dataset.nappletParking = '';
        parking.hidden = true;
        host.append(parking);
      }
      place(el, body ?? (parking as HTMLElement));
    }
  }
  for (const [view, body] of next.bodies) {
    const el = own.el(view);
    if (!el) continue;
    for (const child of Array.from(body.children))
      if (child !== el && !child.hasAttribute('hidden')) {
        closeXFrames(child);
        child.remove();
      }
    el.hidden = false;
    place(el, body);
  }
  if (previous && previous.el !== next.el) previous.el.remove();
  strips(next.panes);
}
