// Tab click vs drag. Dropping on a pane edge splits it; on the body joins its tab stack; on a tab strip
// inserts at the pointer position (reorder), previewed as a caret between tabs. A folded tile only takes the tab in.
import { h } from '../shared/h.ts';
import type { Zone } from './layout.ts';
import { actOnRelease, createLayoutGesture, createShown } from './layout-gesture.ts';
import { scrollAtEdge, tabScrollPort } from './strip.ts';

const DRAG_PX = 5;
const HOLD_MS = 400;
const TOUCH_SLOP_PX = 8;

type DragOpts = {
  source?: { paneId: string; present(): boolean };
  onClick(): void;
  onDrag?(): void;
  onDrop(paneId: string, zone: Zone, index?: number): void;
  /** False for a drop that changes nothing (the grabbed tab's own place); a fresh tab always moves. */
  moves?(paneId: string, zone: Zone, index?: number): boolean;
};

const isTouchTab = (e: PointerEvent, o: DragOpts): boolean =>
  e.pointerType === 'touch' && o.source !== undefined;

export function zoneAt(r: DOMRect, x: number, y: number): Zone {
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

function previewRect(r: DOMRect, zone: Zone): [number, number, number, number] {
  const { left: x, top: y, width: w, height: hh } = r;
  if (zone === 'left') return [x, y, w / 2, hh];
  if (zone === 'right') return [x + w / 2, y, w / 2, hh];
  if (zone === 'top') return [x, y, w, hh / 2];
  if (zone === 'bottom') return [x, y + hh / 2, w, hh / 2];
  return [x, y, w, hh];
}

/** Insertion index among tab rects (strip order) for pointer x, plus the caret x position. */
export function insertAt(tabs: readonly DOMRect[], x: number): [number, number] {
  const i = tabs.findIndex((r) => x < r.left + r.width / 2);
  const index = i < 0 ? tabs.length : i;
  const caret =
    index < tabs.length ? (tabs[index]?.left ?? 0) : (tabs[tabs.length - 1]?.right ?? 0);
  return [index, caret];
}

/** The same in a column of tabs: the index for pointer y, and the caret's y. */
export function insertAtColumn(tabs: readonly DOMRect[], y: number): [number, number] {
  const i = tabs.findIndex((r) => y < r.top + r.height / 2);
  const index = i < 0 ? tabs.length : i;
  const caret =
    index < tabs.length ? (tabs[index]?.top ?? 0) : (tabs[tabs.length - 1]?.bottom ?? 0);
  return [index, caret];
}

/** Pointer activation is resolved by the grab; keyboard and programmatic activation still fire click. */
export function bindTabGrab(
  button: HTMLButtonElement,
  press: (e: PointerEvent, activate: () => void) => void,
  activate: () => void,
): void {
  button.setAttribute('data-tab-grab', '');
  button.addEventListener('pointerdown', (e) => press(e, activate));
  button.addEventListener('click', (e) => {
    if (e.detail === 0) activate();
  });
}

/** A single grab per workspace, with capture on the overlay that survives closing a menu or redrawing tabs. */
export function createTabDrag(
  layer: HTMLElement,
  panes: () => ReadonlyMap<string, HTMLElement> | undefined,
  gesture = createLayoutGesture(),
) {
  let held: ({ pointerId: number } & ReturnType<typeof trackDrag>) | undefined;
  const cancel = (): void => held?.cancel();
  const ignoreSecond = (e: PointerEvent): void => {
    if (!held || e.pointerId === held.pointerId) return;
    // Swallow its eventual click as well, even if the owner drops before this pointer comes up.
    layer.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onEscape = (e: KeyboardEvent): void => {
    if (!held || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  window.addEventListener('pointerdown', ignoreSecond, true);
  window.addEventListener('keydown', onEscape, true);
  return {
    start(e: PointerEvent, label: string, opts: DragOpts): void {
      if (held || !panes() || e.button !== 0) return;
      const release = gesture.begin('tab', cancel);
      if (!release) return;
      if (!isTouchTab(e, opts)) e.preventDefault();
      layer.setPointerCapture(e.pointerId);
      held = {
        pointerId: e.pointerId,
        ...trackDrag(e, layer, panes, label, opts, () => {
          held = undefined;
          release();
        }),
      };
    },
    redraw(): void {
      held?.redraw();
    },
    dispose() {
      cancel();
      window.removeEventListener('pointerdown', ignoreSecond, true);
      window.removeEventListener('keydown', onEscape, true);
    },
  };
}

function trackDrag(
  e: PointerEvent,
  layer: HTMLElement,
  panes: () => ReadonlyMap<string, HTMLElement> | undefined,
  label: string,
  o: DragOpts,
  release: () => void,
) {
  const touchTab = isTouchTab(e, o);
  const ownPointer = (ev: PointerEvent): boolean => ev.pointerId === e.pointerId;
  let pickedUp = false;
  let swiping = false;
  let restingPoint = e;
  let lastPoint: PointerEvent | undefined;
  let frame = 0;
  let target: [string, Zone, number?] | undefined;
  const shown = createShown(
    () => lastPoint && { value: target, x: lastPoint.clientX, y: lastPoint.clientY },
  );
  const preview = h('div', { class: 'drop' });
  const ghost = h('div', { class: 'ghost' }, label);
  const placeGhost = (ev: PointerEvent, origin: DOMRect): void => {
    ghost.style.transform = `translate(${ev.clientX - origin.left + 12}px, ${ev.clientY - origin.top + 8}px)`;
  };
  const lift = (): void => {
    pickedUp = true;
    o.onDrag?.();
    preview.hidden = true;
    layer.append(preview, ghost);
  };
  const hold = touchTab
    ? setTimeout(() => {
        placeGhost(restingPoint, layer.getBoundingClientRect());
        lift();
        navigator.vibrate?.(10);
      }, HOLD_MS)
    : undefined;
  const paint = (ev: PointerEvent, elapsed = 0): void => {
    shown.mark();
    const origin = layer.getBoundingClientRect();
    const rects = [...(panes() ?? [])].map(
      ([id, el]) => [id, el, el.getBoundingClientRect()] as const,
    );
    placeGhost(ev, origin);
    const hit = rects.find(
      ([, , r]) =>
        ev.clientX >= r.left &&
        ev.clientX < r.right &&
        ev.clientY >= r.top &&
        ev.clientY < r.bottom,
    );
    preview.hidden = !hit;
    if (!hit) {
      target = undefined;
      return;
    }
    const [id, pane, r] = hit;
    if (pane.classList.contains('min')) {
      target = [id, 'center'];
      preview.className = 'drop';
      preview.style.cssText = `left:${r.left - origin.left}px;top:${r.top - origin.top}px;width:${r.width}px;height:${r.height}px`;
      return;
    }
    const strip = pane.querySelector('.strip')?.getBoundingClientRect();
    const column = pane.classList.contains('vtabs');
    if (
      strip &&
      ev.clientX >= strip.left &&
      ev.clientX < strip.right &&
      ev.clientY >= strip.top &&
      ev.clientY < strip.bottom
    ) {
      const port = id === o.source?.paneId ? tabScrollPort(pane) : null;
      if (
        port &&
        scrollAtEdge(
          port,
          port.getBoundingClientRect(),
          column ? ev.clientY : ev.clientX,
          column,
          elapsed,
        )
      ) {
        const then = performance.now();
        frame = requestAnimationFrame((now) => paint(ev, Math.max(1, Math.min(now - then, 32))));
      }
      const tabs = [...pane.querySelectorAll('.tabrow > .tab')].map((t) =>
        t.getBoundingClientRect(),
      );
      const [index, caret] = column ? insertAtColumn(tabs, ev.clientY) : insertAt(tabs, ev.clientX);
      target = [id, 'center', index];
      preview.className = 'drop caret';
      preview.style.cssText = column
        ? `left:${strip.left - origin.left + 3}px;top:${caret - origin.top - 1}px;width:${strip.width - 6}px;height:2px`
        : `left:${caret - origin.left - 1}px;top:${strip.top - origin.top + 3}px;height:${strip.height - 6}px`;
      return;
    }
    const body = pane.querySelector('.body')?.getBoundingClientRect() ?? r;
    target = [id, zoneAt(body, ev.clientX, ev.clientY)];
    const [x, y, w, hh] = previewRect(r, target[1]);
    preview.className = 'drop';
    preview.style.cssText = `left:${x - origin.left}px;top:${y - origin.top}px;width:${w}px;height:${hh}px`;
  };
  const repaint = (): void => {
    cancelAnimationFrame(frame);
    if (lastPoint) paint(lastPoint);
  };
  const move = (ev: PointerEvent): void => {
    if (!ownPointer(ev) || swiping) return;
    const from = pickedUp ? restingPoint : e;
    const distance = Math.hypot(ev.clientX - from.clientX, ev.clientY - from.clientY);
    if (touchTab && !pickedUp) {
      if (distance >= TOUCH_SLOP_PX) {
        swiping = true;
        clearTimeout(hold);
      } else restingPoint = ev;
      return;
    }
    if (!lastPoint && distance < DRAG_PX) return;
    if (!pickedUp) lift();
    lastPoint = ev;
    repaint();
  };
  const events = new AbortController();
  const cancel = (): void => {
    events.abort();
    clearTimeout(hold);
    cancelAnimationFrame(frame);
    shown.stop();
    preview.remove();
    ghost.remove();
    // The browser releases capture on up/cancel. A cancelled press still ends on the overlay.
    release();
  };
  const end = (ev: PointerEvent): void => {
    if (!ownPointer(ev)) return;
    const near = shown.at(ev.clientX, ev.clientY)?.value;
    move(ev);
    const moving = (d: typeof target) => (d && (o.moves?.(...d) ?? true) ? d : undefined);
    // Within SLIP_PX the last painted frame decides, unless it showed a drop that changes nothing (the move into a
    // target can come in the release frame). A release on no tile (a flick past an edge) keeps the last frame's.
    const drop = moving(near) ?? target ?? moving(shown.last());
    cancel();
    if (!pickedUp && !swiping) actOnRelease(ev, o.onClick);
    else if (drop) o.onDrop(...drop);
  };
  const interrupted = (ev: PointerEvent): void => {
    if (ownPointer(ev)) cancel();
  };
  const listen = { signal: events.signal };
  // WebKit can send a touch pointerup to the source even with explicit capture.
  const capture = { ...listen, capture: true };
  window.addEventListener('pointermove', move, capture);
  window.addEventListener('pointerup', end, capture);
  window.addEventListener('pointercancel', interrupted, capture);
  layer.addEventListener('lostpointercapture', interrupted, listen);
  window.addEventListener('blur', cancel, listen);
  if (touchTab) {
    const blockPan = (ev: Event): void => void (pickedUp && ev.cancelable && ev.preventDefault());
    const blocking = { ...capture, passive: false };
    // A second finger must not start a pan during a grab. An original target detached by redraw still gets touchmove.
    window.addEventListener('touchmove', blockPan, blocking);
    e.target?.addEventListener('touchmove', blockPan, blocking);
  }
  return {
    cancel,
    redraw(): void {
      // A fresh-tab grab owns no existing tab; only its live drop target matters.
      if (o.source && !o.source.present()) return cancel();
      repaint();
      shown.refresh();
    },
  };
}
