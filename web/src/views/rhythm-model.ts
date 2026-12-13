// Posting rhythm (docs/interface-profile.md#p5-posting-rhythm): one person's loaded events counted by weekday and
// hour in a time zone. Pure, so the bucketing, the zone and the edges are tested without a page.
import type { Row } from '../engine/protocol.ts';

export const RHYTHM_KINDS = ['posts', 'replies', 'all'] as const;
export type RhythmKind = (typeof RHYTHM_KINDS)[number];
/** Rows asked for at first and per Include older; LIMIT in feed-paging.ts caps one window at 800. */
export const RHYTHM_STEP = 200;
export const RHYTHM_MOST = 800;
/** Below this many the peaks are not named: two or three events make a pattern out of chance. */
export const RHYTHM_SPARSE = 20;

export type Rhythm = {
  /** 7 x 24 counts, Sunday first: `cells[day * 24 + hour]`. */
  readonly cells: readonly number[];
  readonly days: readonly number[];
  readonly hours: readonly number[];
  readonly max: number;
  readonly total: number;
  readonly oldest?: number;
  readonly newest?: number;
};

/** The person's own event in a row and its time, or nothing when the row is someone else's (a reposted original,
 * a reacted-to note) or not published yet. An act by the person counts at the act's time. */
export function rhythmEvent(row: Row, pubkey: string): { id: string; at: number } | undefined {
  if (row.kind !== 'note' || row.pending) return undefined;
  const act = row.selfAct ?? row.act;
  if (act?.actor.pubkey === pubkey) return { id: act.id, at: act.at ?? row.at };
  if (row.author.pubkey !== pubkey) return undefined;
  return { id: row.id, at: row.postAt ?? row.at };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formats = new Map<string, Intl.DateTimeFormat>(); // bound: zones met in one page, normally one

/** Weekday (0 Sunday) and hour (0 to 23) of `at` in `zone` (absent: the page's zone). */
export function weekHour(at: number, zone?: string): [day: number, hour: number] {
  const name = zone ?? '';
  let format = formats.get(name);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    });
    formats.set(name, format);
  }
  let day = 0;
  let hour = 0;
  for (const part of format.formatToParts(at)) {
    if (part.type === 'weekday') day = Math.max(0, WEEKDAYS.indexOf(part.value));
    else if (part.type === 'hour') hour = Number(part.value) % 24;
  }
  return [day, hour];
}

/** Counts each distinct event of `pubkey` among `rows` once. */
export function rhythmOf(rows: readonly Row[], pubkey: string, zone?: string): Rhythm {
  const cells = new Array<number>(168).fill(0);
  const days = new Array<number>(7).fill(0);
  const hours = new Array<number>(24).fill(0);
  const seen = new Set<string>(); // bound: the rows of one window, at most RHYTHM_MOST
  let oldest: number | undefined;
  let newest: number | undefined;
  for (const row of rows) {
    const event = rhythmEvent(row, pubkey);
    if (!event || seen.has(event.id) || !Number.isFinite(event.at)) continue;
    seen.add(event.id);
    const [day, hour] = weekHour(event.at, zone);
    cells[day * 24 + hour]!++;
    days[day]!++;
    hours[hour]!++;
    oldest = oldest === undefined ? event.at : Math.min(oldest, event.at);
    newest = newest === undefined ? event.at : Math.max(newest, event.at);
  }
  return { cells, days, hours, max: Math.max(0, ...cells), total: seen.size, oldest, newest };
}

/** Shade 0 (none) to 4 (the busiest cell): equal steps of the busiest cell, so one event is never invisible. */
export const level = (count: number, max: number): number =>
  count <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((4 * count) / max));

/** Indexes holding the largest value, in order; empty when everything is zero. */
export function peaks(values: readonly number[]): number[] {
  const most = Math.max(0, ...values);
  return most ? [...values.keys()].filter((i) => values[i] === most) : [];
}

export const hourText = (hour: number): string => `${String(hour % 24).padStart(2, '0')}:00`;
