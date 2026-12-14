// Calendar schedules in the reader's own zone. The engine sends checked values (calendar-types.ts): a date-based
// event as zone-free `YYYY-MM-DD` days with an exclusive end, a timed one as milliseconds with the author's zone
// names. Here they are placed against the reader's clock and worded; nothing is parsed from an event.
import type { CalendarDates, CalendarRow, CalendarTimes } from '../engine/calendar-types.ts';

export type Phase = 'upcoming' | 'now' | 'past';
const DAY_MS = 86_400_000;

/** Local midnight of a `YYYY-MM-DD` day (years 0000 to 9999); NaN for anything that is not one. A day whose
 *  midnight a zone transition skips starts at its first local instant; a civil date the zone skips entirely is
 *  NaN, so such an event has no usable start. */
export function localDay(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return Number.NaN;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const date = new Date(y, mo, d);
  date.setFullYear(y); // years below 100 are not 19xx
  return date.getMonth() === mo && date.getDate() === d ? date.getTime() : Number.NaN;
}
/** The local start of the day after `ms`. The next civil date is set first and only then its midnight, so a
 *  skipped midnight on the day of `ms` cannot carry its hour into the next day. `setFullYear` keeps years 0-99
 *  (the constructor would map them to 19xx); a skipped midnight resolves to the day's first instant, and a skipped
 *  civil date to the start of the day after it. */
export const nextDay = (ms: number): number => {
  const from = new Date(ms);
  const d = new Date(0);
  d.setFullYear(from.getFullYear(), from.getMonth(), from.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
/** First instant and exclusive end, in ms. A date event ends at the local midnight of its end day (or the day
 * after its start); a timed event without an end is an instant. */
export function span(s: CalendarRow['schedule']): { start: number; end: number } {
  if (s.k === 'time') return { start: s.start, end: s.end ?? s.start };
  const start = localDay(s.start);
  const end = s.end ? localDay(s.end) : Number.NaN;
  return { start, end: end > start ? end : nextDay(start) };
}
export function phase(s: CalendarRow['schedule'], now: number): Phase {
  const { start, end } = span(s);
  if (now < start) return 'upcoming';
  return now < end ? 'now' : 'past';
}
/** The local midnight of today: what `since` carries so relays are asked for the coming days. */
export const todayStart = (now: number): number => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Upcoming (and happening now) soonest first, past most recent first. Rows with no usable start are left out. */
export function splitByTime(
  rows: readonly CalendarRow[],
  now: number,
): { upcoming: CalendarRow[]; past: CalendarRow[] } {
  const timed = rows
    .map((row) => ({ row, ...span(row.schedule) }))
    .filter((r) => Number.isFinite(r.start));
  const order = (a: { start: number; row: CalendarRow }, b: { start: number; row: CalendarRow }) =>
    a.start - b.start || a.row.address.localeCompare(b.row.address);
  const ahead = (r: { row: CalendarRow }): boolean => phase(r.row.schedule, now) !== 'past';
  return {
    upcoming: timed
      .filter(ahead)
      .sort(order)
      .map((r) => r.row),
    past: timed
      .filter((r) => !ahead(r))
      .sort((a, b) => order(b, a))
      .map((r) => r.row),
  };
}

/** A zone name Intl accepts, or undefined. */
export function knownZone(zone: string | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}
export const readerZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const sameYear = (a: number, b: number): boolean =>
  new Date(a).getFullYear() === new Date(b).getFullYear();
const dayOptions = (ms: number, now: number): Intl.DateTimeFormatOptions => ({
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  ...(sameYear(ms, now) ? {} : { year: 'numeric' }),
});

/** "Sat, Dec 19" or "Dec 27 – 30"; the exclusive end day is not shown, the last day is. */
export function wordDates(s: CalendarDates, lang: string, now: number): string {
  const { start, end } = span(s);
  const last = new Date(end);
  last.setDate(last.getDate() - 1);
  const f = new Intl.DateTimeFormat(lang, dayOptions(start, now));
  return last.getTime() > start ? f.formatRange(start, last.getTime()) : f.format(start);
}
/** "Sat, Dec 19, 19:00 – 21:30" in `zone` (the reader's when absent). */
export function wordTimes(s: CalendarTimes, lang: string, now: number, zone?: string): string {
  const f = new Intl.DateTimeFormat(lang, {
    ...dayOptions(s.start, now),
    hour: 'numeric',
    minute: '2-digit',
    ...(zone ? { timeZone: zone } : {}),
  });
  return s.end && s.end > s.start ? f.formatRange(s.start, s.end) : f.format(s.start);
}
/** The author's own zone, when it is a real one and not the reader's: the same times there. */
export function authorZone(s: CalendarTimes, reader = readerZone()): string | undefined {
  const zone = knownZone(s.startTz);
  return zone && zone !== knownZone(reader) ? zone : undefined;
}
/** The organizer's zones for the second line. `end` is set only when the end names a real zone other than the
 *  start's (a flight, a call across zones); the start then falls back to the reader's zone when it names none.
 *  Undefined when both are the reader's own. */
export function authorZones(
  s: CalendarTimes,
  reader = readerZone(),
): { start: string; end?: string } | undefined {
  const here = knownZone(reader) ?? reader;
  const start = knownZone(s.startTz) ?? here;
  const end = s.end ? knownZone(s.endTz) : undefined;
  if (end && end !== start) return { start, end };
  return start !== here ? { start } : undefined;
}
/** Hours and minutes of a timed event's length, or undefined for an instant or a long one (a day or more). */
export function length(s: CalendarTimes): { h: number; m: number } | undefined {
  const ms = (s.end ?? s.start) - s.start;
  if (ms <= 0 || ms >= DAY_MS) return undefined;
  const minutes = Math.round(ms / 60_000);
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}
/** The leaf beside a row: the start's month (short) and day number in the reader's zone. */
export function leaf(s: CalendarRow['schedule'], lang: string): { month: string; day: string } {
  const at = span(s).start;
  if (!Number.isFinite(at)) return { month: '', day: '' };
  return {
    month: new Intl.DateTimeFormat(lang, { month: 'short' }).format(at),
    day: String(new Date(at).getDate()),
  };
}
