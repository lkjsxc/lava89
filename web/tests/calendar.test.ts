import { describe, expect, it, vi } from 'vitest';
import type { CalendarRow } from '../src/engine/calendar-types.ts';
import { mockCalendar, mockRsvp } from '../src/engine/mock/calendar.ts';
import { SELF } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { renderCalendarRow, whenLines } from '../src/views/calendar-row.ts';
import { type RsvpPending, rsvpControls } from '../src/views/calendar-rsvp.ts';
import {
  authorZone,
  authorZones,
  knownZone,
  length,
  localDay,
  nextDay,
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

  it('steps date-based days in every accepted year, leap days included', () => {
    const end = (start: string) => span({ k: 'date', start }).end;
    expect(end('0001-01-01')).toBe(localDay('0001-01-02'));
    expect(new Date(end('0001-01-01')).getFullYear()).toBe(1);
    expect(end('0099-12-31')).toBe(localDay('0100-01-01'));
    expect(end('2028-02-28')).toBe(localDay('2028-02-29'));
    expect(end('2028-02-29')).toBe(localDay('2028-03-01'));
    expect(localDay('2027-02-29')).toBeNaN();
  });

  it('ends a day at the next local midnight when its own midnight is skipped', () => {
    const zone = process.env.TZ;
    try {
      // São Paulo skipped 2018-11-04 00:00 (clocks went to 01:00); the 5th has a real midnight.
      process.env.TZ = 'America/Sao_Paulo';
      const start = localDay('2018-11-04');
      expect(new Date(start).getHours()).toBe(1);
      expect(nextDay(start)).toBe(new Date(2018, 10, 5).getTime());
      expect(new Date(nextDay(start)).getHours()).toBe(0);
      expect(span({ k: 'date', start: '2018-11-04' }).end).toBe(localDay('2018-11-05'));
      // Samoa skipped 2011-12-30 entirely: it has no start, and the 29th ends when the 31st begins.
      process.env.TZ = 'Pacific/Apia';
      expect(localDay('2011-12-30')).toBeNaN();
      expect(nextDay(localDay('2011-12-29'))).toBe(localDay('2011-12-31'));
      process.env.TZ = 'UTC';
      expect(new Date(nextDay(localDay('0001-01-01'))).getFullYear()).toBe(1);
    } finally {
      process.env.TZ = zone;
    }
  });

  it('names a distinct end zone beside the start’s', () => {
    const s = {
      k: 'time',
      start: Date.UTC(2026, 11, 20, 3),
      end: Date.UTC(2026, 11, 20, 15),
      startTz: 'America/New_York',
      endTz: 'Asia/Tokyo',
    } as const;
    expect(authorZones(s, 'Europe/Berlin')).toEqual({
      start: 'America/New_York',
      end: 'Asia/Tokyo',
    });
    expect(authorZones({ ...s, endTz: 'America/New_York' }, 'Europe/Berlin')).toEqual({
      start: 'America/New_York',
    });
    expect(authorZones({ ...s, startTz: undefined }, 'Asia/Tokyo')).toBeUndefined();
    expect(
      authorZones({ ...s, startTz: undefined, endTz: 'Bad/Zone' }, 'Asia/Tokyo'),
    ).toBeUndefined();
    setLang('en');
    const zone = whenLines(row({ schedule: s }), at(2026, 6, 1)).zone ?? '';
    expect(zone).toContain('America/New_York');
    expect(zone).toContain('Asia/Tokyo');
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
    const pending: RsvpPending = new Map();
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

  it('keeps each account’s pending answer to itself, whichever send settles first', async () => {
    setLang('en');
    const { env } = setup();
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    let me = a;
    const sign = (pubkey: string) => ({ author: { pubkey }, signer: 'local' });
    Object.assign(env.engine, {
      me: () => me,
      accounts: createSignal({ active: a, accounts: [sign(a), sign(b)] }),
    });
    for (const aFirst of [true, false]) {
      me = a;
      const settle: ((r: { ok: boolean }) => void)[] = [];
      const act = vi.fn(() => new Promise<{ ok: boolean }>((done) => settle.push(done)));
      Object.assign(env.engine, { act });
      const pending: RsvpPending = new Map();
      const pressed = (status: string, over: Partial<CalendarRow> = {}) =>
        rsvpControls(row(over), env, pending, () => {})
          .querySelector(`[data-f="rsvp-${status}"]`)
          ?.getAttribute('aria-pressed');
      rsvpControls(row(), env, pending, () => {})
        .querySelector<HTMLElement>('[data-f="rsvp-accepted"]')
        ?.click();
      expect(pressed('accepted')).toBe('true');
      // B sees its own answer, not A's choice in flight, and can send its own.
      me = b;
      expect(pressed('accepted', { myRsvp: 'declined' })).toBe('false');
      expect(pressed('declined', { myRsvp: 'declined' })).toBe('true');
      rsvpControls(row({ myRsvp: 'declined' }), env, pending, () => {})
        .querySelector<HTMLElement>('[data-f="rsvp-tentative"]')
        ?.click();
      expect(act).toHaveBeenCalledTimes(2);
      const [first, second] = aFirst ? [settle[0]!, settle[1]!] : [settle[1]!, settle[0]!];
      first({ ok: true });
      await Promise.resolve();
      await Promise.resolve();
      // The settled send cleared only its own entry.
      expect(pending.size).toBe(1);
      expect(pressed('tentative')).toBe(aFirst ? 'true' : 'false');
      second({ ok: true });
      await Promise.resolve();
      await Promise.resolve();
      expect(pending.size).toBe(0);
    }
  });

  it('says an answer no relay confirmed is not shown yet', async () => {
    setLang('en');
    const { env } = setup();
    const me = 'a'.repeat(64);
    Object.assign(env.engine, {
      me: () => me,
      accounts: createSignal({
        active: me,
        accounts: [{ author: { pubkey: me }, signer: 'local' }],
      }),
      act: vi.fn(() => Promise.resolve({ ok: false })),
    });
    rsvpControls(row(), env, new Map(), () => {})
      .querySelector<HTMLElement>('[data-f="rsvp-accepted"]')
      ?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(env.layer.textContent).toContain('did not confirm');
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
