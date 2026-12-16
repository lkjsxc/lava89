// Time rail input and drawing. See docs/interface-time.md.
import type { Anchor, Timeline } from '../engine/protocol.ts';
import { localZone } from '../shared/format.ts';
import type { Keeper, Place } from './feed-place.ts';
import { type RailRow, rowNode, rowTime, timeText, topRow } from './row-time.ts';
import { railDays } from './time-days.ts';
import {
  createMarkPainter,
  createTimeRailNodes,
  drawCurrentYear,
  fitTimeRail,
  scrolledY,
  scrollShare,
} from './time-draw.ts';
import { railInput } from './time-input.ts';
import { type Label, snap } from './time-marks.ts';
import { drawnKey, nearPlace } from './time-near.ts';
import { createTimePreview, dated } from './time-preview.ts';
import { noteToPlace, placeToNote, type TimePlace, timeScale } from './time-scale.ts';
import { createSeeker } from './time-seek.ts';

/** How long a landed key jump may wait for its row before it is no longer worth saying. */
const SAY_MS = 1000;
export function mountTimeRail(o: {
  candidate(): boolean;
  version(): number;
  el: HTMLElement;
  list: HTMLElement;
  tail: HTMLElement;
  keeper: Keeper;
  rows(): readonly RailRow[];
  head?(): string | undefined;
  ensure?(key: string): void;
  seek(anchor: Anchor): void;
  older?(anchor: Anchor, at: number, key?: string): boolean;
  cancelOlder?(): void;
  seekExpired?(): void;
  active(): boolean;
}) {
  const { el, list, keeper } = o;
  const { rail, marks, lens, grip, hoverLine, live, pin } = createTimeRailNodes(el);
  const painter = createMarkPainter(marks, lens);
  const available = (): boolean => o.candidate() && o.version() >= 5;
  el.classList.toggle('has-time-rail', available());
  let data: Timeline | undefined;
  let shape: Timeline | undefined; // what the map is drawn from; frozen while a press is held
  let zone = localZone();
  let bands = timeScale([], 0);
  let axis = { inset: 0, height: 1 };
  let labels: readonly Label[] = [];
  const preview = createTimePreview();
  let frame = 0;
  let hadRows = false;
  let held = false;
  let openEdge = false;
  let plain = false; // nothing counted yet: the grip says only the share scrolled
  let pointerY = 0;
  let hoverY: number | undefined;
  let landed = false;
  let speak = false;
  let landTimer: ReturnType<typeof setTimeout> | undefined;
  const first = (): RailRow | undefined =>
    topRow(el, list, (key) => o.rows().find((r) => r.key === key)) ?? o.rows().findLast(dated);
  let placed = new Map<string, Timeline['positions'][number]>();
  const position = (key: string | undefined) => (key === undefined ? undefined : placed.get(key));
  const near = (row: RailRow | undefined) => nearPlace(o.rows(), row?.key, position);
  const readingAt = (row: RailRow | undefined): number => position(row?.key)?.at ?? rowTime(row);
  const latest = (p: TimePlace) => !!o.head && p.offset === 0 && p.month === data?.months[0]?.at;
  const keyAt = (p: TimePlace) =>
    drawnKey(data?.positions ?? [], p, (key) => {
      if (!rowNode(list, key)) o.ensure?.(key);
      return Boolean(rowNode(list, key));
    });
  const days = () => railDays(shape, zone);
  const current = () => {
    const row = first();
    const time = position(row?.key);
    if (!row || !time) return;
    const off =
      (rowNode(list, row.key)?.getBoundingClientRect().top ?? 0) - el.getBoundingClientRect().top;
    return { time, place: { key: row.key, off } };
  };
  const seeker = createSeeker({
    scrollTo(p: TimePlace, saved?: Place): boolean {
      const key = saved?.key ?? (latest(p) ? o.head?.() : keyAt(p));
      if (!key) return false;
      let node = rowNode(list, key);
      if (!node && o.ensure) o.ensure(key), (node = rowNode(list, key));
      if (!node) return false;
      const footer = o.tail.previousElementSibling?.getBoundingClientRect().height ?? 0;
      o.tail.style.height = `${Math.max(0, el.clientHeight - node.offsetHeight - footer)}px`;
      keeper.set(saved ?? { key, off: 0 }, true);
      return true;
    },
    seek: o.seek,
    latest,
    current,
    landed: () => land(),
    expired() {
      speak = false;
      o.seekExpired?.();
    },
    sync: () => sync(),
  });
  const { s } = seeker;
  const land = (): void => {
    if (held) return;
    landed = true;
    clearTimeout(landTimer);
    landTimer = setTimeout(() => ((landed = false), sync()), SAY_MS);
  };
  const at = (y: number): TimePlace =>
    snap(labels, y)?.place ?? placeToNote(bands, y) ?? { month: 0, offset: 0 };
  // Nothing floats beside the rail (owner, 2026-12-05): the marks say where the grip is. A jump made by a key is
  // still said once, to a screen reader, when its row is there.
  const say = (row: RailRow | undefined): void => {
    if (!landed || !speak || held || s.waiting || s.pending) return;
    const at = readingAt(row);
    if (at) (speak = false), (live.textContent = timeText(at));
  };
  const paint = (): void => {
    frame = 0;
    const view = el.clientHeight;
    if (!held) shape = data; // Freeze the map and scroll mode until release, even before the first count.
    const counted = Boolean(shape?.supported && shape.months.length);
    const visible = available();
    el.classList.toggle('has-time-rail', visible);
    plain = !counted && visible;
    const rows = o.rows();
    const needsGrip = rows.some(dated) || el.scrollHeight > view + 1;
    rail.hidden = !view || !visible;
    grip.hidden = !needsGrip;
    rail.classList.toggle('empty', !needsGrip);
    rail.classList.toggle('plain', plain);
    if (rail.hidden) return;
    axis = fitTimeRail(rail, view);
    const { height, inset } = axis;
    bands = timeScale(plain ? [] : (shape?.months ?? []), height);
    rail.classList.toggle('open-end', data?.older === true);
    const loaded = plain ? preview.read(rows, zone, held) : undefined;
    const local = Boolean(loaded || days());
    seeker.settle(data);
    const row = first();
    const p = near(row);
    // A released jump whose rows are still on the way keeps the grip where it was sent, dimmed until they arrive.
    // Going back to the old reading place meanwhile read as the tap snapping back, and a 1px line at the target as a
    // line left behind (owner, 2026-12-12, Post 233956).
    const target = held || plain ? undefined : (s.waiting ?? s.pending);
    rail.classList.toggle('seeking', !!target);
    const place = target ?? (plain ? undefined : p);
    const y = held ? pointerY : place ? noteToPlace(bands, place) : scrolledY(el, height);
    labels = painter.draw(
      loaded ? timeScale(loaded.months, height) : bands,
      loaded ?? shape,
      height,
      rail.offsetWidth,
      zone,
      local,
    );
    painter.lens(held ? pointerY : undefined, height);
    drawCurrentYear(
      marks,
      local ? readingAt(row) : (place?.month ?? data?.months[0]?.at ?? 0),
      local,
    );
    const centre = Math.min(view - inset, Math.max(inset, y + inset));
    grip.style.top = `${centre}px`;
    say(row);
    // The line marks a fine pointer (hovering or holding). Older posts loading say so in the flow, not on the rail: a
    // line at the open end stayed after the press (owner, 2026-12-12, Post 233956).
    const pointed = held ? pointerY : hoverY;
    hoverLine.hidden = pointed === undefined || rail.classList.contains('touch'); // absent-by-view: a line needs a place
    hoverLine.style.top = `${inset + (pointed ?? 0)}px`;
  };
  const sync = (): void => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  const drag = (y: number): void => {
    pointerY = y;
    if (plain) return void (scrollShare(el, y / axis.height), sync());
    openEdge = Boolean(o.version() >= 31 && o.older && shape?.older && y === axis.height);
    if (!openEdge) o.cancelOlder?.(), seeker.queue(at(y));
    sync();
  };
  const extend = (): boolean => {
    const band = bands.at(-1);
    if (o.version() < 31 || !o.older || !data?.older || !band) return false;
    const target = { month: band.at, offset: band.count - 1 };
    const back = s.origin ?? current();
    if (!o.older({ ...target, returnKey: back?.place.key }, data.oldest, keyAt(target)))
      return false;
    seeker.stop();
    s.back = back;
    sync();
    return true;
  };
  const end = (commit: boolean): void => {
    const was = held;
    held = false;
    // An edge that closed while held (the end of history arrived) no longer pages: go to the place under the pointer,
    // which the open edge never queued, not the last place the drag passed.
    if (was && !(commit && openEdge && extend())) {
      if (openEdge) seeker.queue(at(pointerY));
      seeker.flush();
    }
    if (was && !s.pending) land(); // a released rail tells where it went, then goes
    s.origin = undefined;
    openEdge = false;
    rail.classList.remove('held', 'touch');
    sync();
  };
  const input = railInput({
    el,
    rail,
    y: (clientY) =>
      Math.max(0, Math.min(axis.height, clientY - rail.getBoundingClientRect().top - axis.inset)),
    gripY: () => grip.getBoundingClientRect().top + grip.offsetHeight / 2,
    press(y, touch, grabbed) {
      s.back = undefined;
      s.returning = false;
      s.origin = current();
      held = true;
      rail.classList.add('held');
      rail.classList.toggle('touch', touch);
      if (grabbed) return void ((pointerY = y), sync());
      drag(y), seeker.flush();
    },
    drag,
    release: end,
    hover: (y) => void ((hoverY = y), sync()),
    back: (said) => Boolean(s.back) && (o.cancelOlder?.(), (speak = said), seeker.ret()),
    older: extend,
    usable: () => !rail.hidden && !plain && o.active() && !held && !s.returning,
    jump(to) {
      const p = to(s.waiting ?? s.pending ?? near(first()), bands, days());
      if (!p) return false;
      o.cancelOlder?.();
      speak = true;
      seeker.go(p);
      return true;
    },
  });
  const zoned = (): void => void ((zone = localZone()), sync());
  document.addEventListener('visibilitychange', zoned);
  el.addEventListener('scroll', sync, { passive: true });
  const watch = new ResizeObserver(sync);
  watch.observe(el);
  watch.observe(list);
  sync();
  const stop = (): void => {
    seeker.stop(), clearTimeout(landTimer);
    landed = speak = false;
    input.cancel();
  };
  return {
    sync,
    rowsChanged() {
      const hasRows = available() && o.rows().some(dated);
      const firstRows = hasRows && (!hadRows || rail.hidden);
      hadRows = hasRows;
      if (!firstRows) return sync();
      cancelAnimationFrame(frame);
      paint();
    },
    window() {
      seeker.window();
      sync();
    },
    busy: () => Boolean(s.pending || s.inflight || held),
    timeline(next: Timeline) {
      if (!next.supported && data?.months.length) stop(), (s.back = undefined);
      data = next;
      placed = new Map(next.positions.map((p) => [p.key, p]));
      seeker.timeline(next);
      sync();
    },
    reset() {
      stop();
      (data = shape = s.back = undefined), (placed = new Map());
      preview.clear();
      o.tail.style.height = '';
      sync();
    },
    dispose() {
      stop();
      cancelAnimationFrame(frame);
      watch.disconnect();
      input.dispose();
      pin.remove();
      el.classList.remove('has-time-rail');
      el.removeEventListener('scroll', sync);
      document.removeEventListener('visibilitychange', zoned);
    },
  };
}
