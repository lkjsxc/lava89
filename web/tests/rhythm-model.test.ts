import { describe, expect, it } from 'vitest';
import type { ActRef, Author, NoteRow, ProfileRow, Row } from '../src/engine/protocol.ts';
import {
  hourText,
  level,
  peaks,
  rhythmEvent,
  rhythmOf,
  weekHour,
} from '../src/views/rhythm-model.ts';

const P = 'a'.repeat(64);
const who = (pubkey: string): Author => ({ pubkey, npub: `npub1${pubkey.slice(0, 8)}`, name: 'x' });
const note = (id: string, at: number, over: Partial<NoteRow> = {}): NoteRow =>
  ({ kind: 'note', key: id, id, at, author: who(P), ...over }) as NoteRow;
const header = { kind: 'profile', key: `profile:${P}`, author: who(P) } as ProfileRow;
const utc = (iso: string): number => Date.parse(iso);

describe('posting rhythm buckets', () => {
  it('puts a moment in the weekday and hour of the given zone', () => {
    // Saturday 15:00 UTC is already Sunday midnight in Tokyo, and still Saturday morning in New York.
    expect(weekHour(utc('2026-12-12T15:00:00Z'), 'Asia/Tokyo')).toEqual([0, 0]);
    expect(weekHour(utc('2026-12-12T14:59:00Z'), 'Asia/Tokyo')).toEqual([6, 23]);
    expect(weekHour(utc('2026-12-12T15:00:00Z'), 'America/New_York')).toEqual([6, 10]);
    expect(weekHour(utc('2026-12-12T15:00:00Z'), 'UTC')).toEqual([6, 15]);
    // The spring-forward hour does not exist in New York: 01:59 is followed by 03:00, never 02:00.
    expect(weekHour(utc('2026-03-08T06:59:00Z'), 'America/New_York')).toEqual([0, 1]);
    expect(weekHour(utc('2026-03-08T07:00:00Z'), 'America/New_York')).toEqual([0, 3]);
    // Midnight is hour 0, never 24.
    expect(weekHour(utc('2026-12-14T00:00:00Z'), 'UTC')).toEqual([1, 0]);
  });

  it('counts each of the person’s own events once, at their own time', () => {
    const sunTokyo = utc('2026-12-12T15:30:00Z'); // Sunday 00:30 in Tokyo
    const monTokyo = utc('2026-12-14T12:10:00Z'); // Monday 21:10 in Tokyo
    const act = { id: 'act1', at: monTokyo, actor: who(P) } as ActRef;
    const rows: Row[] = [
      header,
      note('n1', sunTokyo),
      note('n1', sunTokyo), // the same event twice in a window
      note('n2', monTokyo),
      // Someone else's note in the person's Posts (a repost) is not the person's posting.
      note('n3', sunTokyo, { author: who('b'.repeat(64)) }),
      // An act by the person counts at the act's time, even though the row's author is someone else.
      note('n4', sunTokyo, { author: who('b'.repeat(64)), selfAct: act }),
      // Not published yet.
      note('n5', sunTokyo, { pending: true }),
      // The person's own note placed by a later action keeps the note's own time.
      note('n6', monTokyo, { postAt: sunTokyo }),
    ];
    const r = rhythmOf(rows, P, 'Asia/Tokyo');
    expect(r.total).toBe(4);
    expect(r.cells[0 * 24 + 0]).toBe(2);
    expect(r.cells[1 * 24 + 21]).toBe(2);
    expect(r.days).toEqual([2, 2, 0, 0, 0, 0, 0]);
    expect(r.hours[0]).toBe(2);
    expect(r.hours[21]).toBe(2);
    expect(r.max).toBe(2);
    expect([r.oldest, r.newest]).toEqual([sunTokyo, monTokyo]);
    expect(r.cells.reduce((a, b) => a + b, 0)).toBe(r.total);
  });

  it('answers an empty window with zeros and no dates', () => {
    const r = rhythmOf([header], P, 'UTC');
    expect(r).toMatchObject({ total: 0, max: 0, oldest: undefined, newest: undefined });
    expect(r.cells).toHaveLength(168);
    expect(rhythmEvent(header, P)).toBeUndefined();
  });

  it('shades in four equal steps of the busiest cell, never hiding a single event', () => {
    expect(level(0, 10)).toBe(0);
    expect(level(1, 10)).toBe(1);
    expect(level(3, 10)).toBe(2);
    expect(level(6, 10)).toBe(3);
    expect(level(10, 10)).toBe(4);
    expect(level(1, 1)).toBe(4);
    expect(level(5, 0)).toBe(0);
  });

  it('names every place sharing the top, and none when nothing was counted', () => {
    expect(peaks([0, 3, 1, 3])).toEqual([1, 3]);
    expect(peaks([0, 0, 0])).toEqual([]);
    expect(peaks([5])).toEqual([0]);
    expect(hourText(23)).toBe('23:00');
    expect(hourText(24)).toBe('00:00');
  });
});
