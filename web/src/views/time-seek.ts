// Jumps on the time rail (docs/interface-time.md C3). A loaded target scrolls at once; any other asks the engine for a
// window around it. One seek is out at a time: a newer target waits for its answer and is sent next, at most once per
// 80ms, so an answer that arrives late never pulls the list back to an earlier target. Every jump remembers the
// place it started; Backspace returns to the exact row and offset. Nothing marks it on the rail (owner, 2026-12-12,
// Post 233956: the mark read as a line left behind, and a quick tap near it went back instead of jumping).
import type { Anchor, Timeline } from '../engine/protocol.ts';
import type { Place } from './feed-place.ts';
import type { TimePlace } from './time-scale.ts';

const SEEK_MS = 80;
const REPLY_MS = 2000;

export type Back = { place: Place; time: TimePlace };
export type Seeker = ReturnType<typeof createSeeker>;

export function createSeeker(o: {
  /** Scrolls to a loaded note (to `saved`, a row and offset, when given); false when it is not drawn. */
  scrollTo(p: TimePlace, saved?: Place): boolean;
  seek(anchor: Anchor): void;
  latest?(p: TimePlace): boolean;
  /** The reading place now. */
  current(): Back | undefined;
  /** A seek went out. */
  /** A jump arrived where it was going. */
  landed(): void;
  expired(): void;
  sync(): void;
}) {
  const s = {
    /** Asked of the engine, not yet drawn. */
    pending: undefined as TimePlace | undefined,
    /** The latest target, while a seek is out. */
    waiting: undefined as TimePlace | undefined,
    inflight: false,
    back: undefined as Back | undefined,
    returning: false,
    /** Where a held press started. */
    origin: undefined as Back | undefined,
  };
  let sent = Number.NEGATIVE_INFINITY;
  let windowVersion = 0;
  let timelineVersion = 0;
  let pendingVersion = 0;
  let seekingReturn = false;
  let seekingHead = false;
  let requested: TimePlace | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reply: ReturnType<typeof setTimeout> | undefined;
  let queued: { target: TimePlace; remember: boolean } | undefined;
  const release = (): void => {
    clearTimeout(reply);
    reply = undefined;
    s.inflight = false;
    s.pending = requested = undefined;
  };
  const send = (p: TimePlace, anchor: Anchor, returning = false): void => {
    s.pending = requested = p;
    s.inflight = true;
    seekingReturn = returning;
    seekingHead = anchor === 'top';
    sent = performance.now();
    pendingVersion = windowVersion;
    reply = setTimeout(expire, REPLY_MS);
    o.seek(anchor);
  };
  const go = (p: TimePlace, remember = true): void => {
    clearTimeout(timer);
    timer = queued = undefined;
    // A held key can request the same place again before its window arrives.
    if (
      s.inflight &&
      !seekingReturn &&
      requested?.month === p.month &&
      requested.offset === p.offset
    ) {
      s.waiting = undefined;
      o.sync();
      return;
    }
    if (remember && !s.returning) s.back = s.origin ?? o.current();
    if (s.inflight) return void ((s.waiting = p), o.sync());
    const loaded = o.scrollTo(p);
    // A restored screen can report its saved head while the Worker already has a newer one.
    if (o.latest?.(p)) send(p, 'top');
    else if (loaded) (s.pending = undefined), o.landed();
    else send(p, { ...p, returnKey: s.back?.place.key });
    o.sync();
  };
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const p = queued;
    queued = undefined;
    if (p) go(p.target, p.remember);
  };
  const queue = (target: TimePlace, wait = SEEK_MS, remember = true): void => {
    queued = { target, remember };
    timer ??= setTimeout(flush, Math.max(0, wait));
  };
  const returnTo = (): void => {
    const back = s.back;
    if (!back) return;
    if (o.scrollTo(back.time, back.place)) {
      s.back = s.pending = undefined;
      s.returning = false;
      o.landed();
    } else {
      send(back.time, { key: back.place.key }, true);
    }
  };
  const expire = (): void => {
    release();
    o.expired();
    if (s.returning && !seekingReturn) returnTo();
    else {
      s.returning = false;
      const next = queued?.target ?? s.waiting;
      s.waiting = undefined;
      if (next) go(next, false);
    }
    o.sync();
  };
  return {
    s,
    go,
    flush,
    queue,
    /** To where the last jump started, if there is one. */
    ret(): boolean {
      if (!s.back) return false;
      clearTimeout(timer);
      timer = queued = s.waiting = undefined;
      s.returning = true;
      if (!s.inflight) returnTo();
      o.sync();
      return true;
    },
    /** On every paint: land a jump whose window is drawn, then send the target that waited for it. */
    settle(data: Timeline | undefined): void {
      const applied = timelineVersion > pendingVersion;
      if (s.returning && s.inflight && !seekingReturn) {
        // Finish receiving the drag window before asking for the return row.
        if (applied) {
          release();
          returnTo();
        }
        return;
      }
      const canLand = seekingHead ? windowVersion > pendingVersion : !applied || data?.anchor;
      if (s.pending && canLand) {
        const requested = applied && data?.positions.find((p) => p.key === data?.anchor);
        // Evicted meanwhile: the window's anchor is the nearest row, and that is where it lands.
        const target = seekingHead
          ? { month: data?.months[0]?.at ?? s.pending.month, offset: 0 }
          : requested || (applied && data?.anchor ? data.positions[0] : undefined) || s.pending;
        const saved = s.returning ? s.back?.place : undefined;
        const landed =
          o.scrollTo(target, saved) || (saved && applied && data?.anchor && o.scrollTo(target));
        if (landed) {
          s.pending = undefined;
          if (s.returning) (s.back = undefined), (s.returning = false);
          if (!s.waiting) o.landed();
        }
      }
      if (s.inflight && applied) {
        if (s.pending) return expire();
        release();
        // A target the drag queued since is newer than the one that waited: it goes instead.
        if (s.waiting)
          queue(queued?.target ?? s.waiting, sent + SEEK_MS - performance.now(), false);
        s.waiting = undefined;
      }
    },
    window(): void {
      windowVersion++;
    },
    timeline(next: Timeline): void {
      timelineVersion = windowVersion;
      const returned = s.back && next.positions.find((p) => p.key === s.back?.place.key);
      if (s.back && returned) s.back = { ...s.back, time: returned };
    },
    stop(): void {
      clearTimeout(timer);
      timer = queued = s.waiting = undefined;
      release();
      s.returning = seekingReturn = false;
    },
  };
}
