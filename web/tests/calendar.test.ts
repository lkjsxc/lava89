import { describe, expect, it, vi } from 'vitest';
import type { CalendarRow } from '../src/engine/calendar-types.ts';
import { mockCalendar, mockRsvp } from '../src/engine/mock/calendar.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { renderCalendarRow, whenLines } from '../src/views/calendar-row.ts';
import { rsvpControls } from '../src/views/calendar-rsvp.ts';
import {
  authorZone,
  knownZone,
  length,
  localDay,
  phase,
  span,
  splitByTime,
  wordDates,
} from '../src/views/calendar-time.ts';
import { other, setup } from './acts-fixture.ts';

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h).getTime();
const row = (over: Partial<CalendarRow> = {}): CalendarRow => ({
  kind: 'calendarEvent',
  key: 'e1',
  address: `31923:${'c'.repeat(64)}:x`,
  naddr: 'naddr1x',
  author: other,
  at: 0,
  title: 'Meetup',
  schedule: { k: 'time', start: at(2026, 12, 20, 19), end: at(2026, 12, 20, 21) },
  people: 0,
  ...over,
});

describe('calendar times', () => {
  it('reads only real days', () => {
    expect(localDay('2026-12-20')).toBe(at(2026, 12, 20));
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', 'soon', ''])
      expect(localDay(bad)).toBeNaN();
  });

  it('ends a date event at its exclusive end day, or after its one day', () => {
    expect(span({ k: 'date', start: '2026-12-20' })).toEqual({
      start: at(2026, 12, 20),
      end: at(2026, 12, 21),
    });
    expect(span({ k: 'date', start: '2026-12-27', end: '2026-12-31' }).end).toBe(at(2026, 12, 31));
    expect(span({ k: 'time', start: 5 })).toEqual({ start: 5, end: 5 });
  });

  it('places events before, during and after now', () => {
    const day = { k: 'date', start: '2026-12-20' } as const;
    expect(phase(day, at(2026, 12, 19, 23))).toBe('upcoming');
    expect(phase(day, at(2026, 12, 20, 23))).toBe('now');
    expect(phase(day, at(2026, 12, 21))).toBe('past');
    const timed = row().schedule;
    expect(phase(timed, at(2026, 12, 20, 20))).toBe('now');
    expect(phase({ k: 'time', start: 10 }, 10)).toBe('past');
  });

  it('lists upcoming soonest first and past most recent first, without unusable rows', () => {
    const now = at(2026, 12, 15, 12);
    const rows = [
      row({ key: 'later', address: 'b', schedule: { k: 'date', start: '2026-12-30' } }),
      row({ key: 'soon', address: 'a' }),
      row({ key: 'today', address: 'c', schedule: { k: 'date', start: '2026-12-15' } }),
      row({ key: 'old', address: 'd', schedule: { k: 'time', start: at(2026, 12, 1) } }),
      row({ key: 'older', address: 'e', schedule: { k: 'date', start: '2026-11-02' } }),
      row({ key: 'broken', address: 'f', schedule: { k: 'date', start: '2026-02-30' } }),
    ];
    const { upcoming, past } = splitByTime(rows, now);
    expect(upcoming.map((r) => r.key)).toEqual(['today', 'soon', 'later']);
    expect(past.map((r) => r.key)).toEqual(['old', 'older']);
  });

  it('names the organizer’s zone only when it is real and not the reader’s', () => {
    expect(knownZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(knownZone('Mars/Olympus')).toBeUndefined();
    const s = { k: 'time', start: at(2026, 12, 20, 19), startTz: 'Asia/Tokyo' } as const;
    expect(authorZone(s, 'Asia/Tokyo')).toBeUndefined();
    expect(authorZone(s, 'Europe/Berlin')).toBe('Asia/Tokyo');
    expect(authorZone({ ...s, startTz: 'Not/AZone' }, 'Europe/Berlin')).toBeUndefined();
  });

  it('words a multi-day event by its last day and a short one by its length', () => {
    setLang('en');
    const words = wordDates(
      { k: 'date', start: '2026-12-27', end: '2026-12-31' },
      'en',
      at(2026, 6, 1),
    );
    expect(words).toContain('27');
    expect(words).toContain('30');
    expect(words).not.toContain('31');
    expect(length({ k: 'time', start: 0, end: 9_000_000 })).toEqual({ h: 2, m: 30 });
    expect(length({ k: 'time', start: 0 })).toBeUndefined();
    expect(whenLines(row(), at(2026, 6, 1)).main).toMatch(/· 2 h$/);
  });
});

describe('calendar views', () => {
  it('draws a row that opens its event in a tab', () => {
    setLang('en');
    const { env, open } = setup();
    const el = renderCalendarRow(row({ title: undefined }), env, at(2026, 12, 20, 20));
    expect(el.querySelector('.cal-title')?.textContent).toBe('Untitled event');
    expect(el.querySelector('.cal-now')?.textContent).toBe('Now');
    (el.querySelector('.cal-when') as HTMLElement).click();
    expect(open).toHaveBeenCalledWith(
      'calendar-event',
      { ref: 'naddr1x', title: 'Untitled event' },
      expect.anything(),
    );
  });

  it('sends an answer only for a reader who can sign, and holds it while it signs', async () => {
    setLang('en');
    const { env } = setup();
    const act = vi.fn(() => Promise.resolve({ ok: true }));
    Object.assign(env.engine, { act });
    const pending = {};
    rsvpControls(row(), env, pending, () => {})
      .querySelector<HTMLElement>('[data-f="rsvp-accepted"]')
      ?.click();
    expect(act).not.toHaveBeenCalled();
    expect(env.layer.textContent).toContain('Sign');
    const me = 'a'.repeat(64);
    Object.assign(env.engine, {
      me: () => me,
      accounts: createSignal({
        active: me,
        accounts: [{ author: { pubkey: me }, signer: 'local' }],
      }),
    });
    const redraw = vi.fn();
    rsvpControls(row(), env, pending, redraw)
      .querySelector<HTMLElement>('[data-f="rsvp-tentative"]')
      ?.click();
    expect(act).toHaveBeenCalledWith({
      a: 'publish',
      as: me,
      what: { k: 'rsvp', address: row().address, status: 'tentative' },
    });
    const held = rsvpControls(row(), env, pending, redraw);
    expect(held.querySelector('[data-f="rsvp-tentative"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(held.querySelector<HTMLButtonElement>('[data-f="rsvp-declined"]')?.disabled).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(redraw).toHaveBeenCalledTimes(2);
  });

  it('mock: scopes, a selected event and the reader’s own answer', () => {
    const w = createWorld(at(2026, 12, 14, 12));
    const me = SELF.author.pubkey;
    const all = mockCalendar(w, { source: 'calendar', account: me });
    expect(all.length).toBeGreaterThan(5);
    expect(mockCalendar(w, { source: 'calendar', show: 'following' })).toEqual([]);
    const first = all[0]!;
    expect(mockRsvp(w, first.address, 'accepted')).toBe(true);
    const [one] = mockCalendar(w, { source: 'calendar', account: me, ref: first.naddr! });
    expect(one?.myRsvp).toBe('accepted');
    expect(one?.rsvp?.answers[0]?.author.pubkey).toBe(me);
    expect(mockRsvp(w, 'nothing', 'accepted')).toBe(false);
  });
});
