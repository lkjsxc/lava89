import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubHandlers } from '../src/engine/client.ts';
import type { NoteRow, Query, Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { mountRhythm } from '../src/views/rhythm.ts';
import { renderProfile } from '../src/views/rows.ts';
import { OTHER, setup as profileSetup, row } from './profile-edit-fixture.ts';

const P = OTHER;
const HOUR = 3_600_000;
// Sunday 2026-12-13 09:00 UTC; with TZ=UTC the page's zone is UTC.
const SUNDAY_9 = Date.parse('2026-12-13T09:00:00Z');
const note = (i: number, at: number): NoteRow =>
  ({ kind: 'note', key: `n${i}`, id: `n${i}`, at, author: row(P).author }) as NoteRow;
const WEEK = 7 * 24 * HOUR;
// 20 Sundays at 09:00 and 10 Mondays at 21:00, weekly back from 2026-12-13.
const habit = (i: number): number =>
  i < 20 ? SUNDAY_9 - i * WEEK : SUNDAY_9 - (i - 20) * WEEK - 6 * 24 * HOUR + 12 * HOUR;
const notes = (n: number, at = (i: number) => SUNDAY_9 - i * 25 * HOUR): Row[] => [
  row(P),
  ...Array.from({ length: n }, (_, i) => note(i, at(i))),
];

function mount(state: object = {}) {
  setLang('en');
  const opened: { query: Query; h: SubHandlers; window: ReturnType<typeof vi.fn> }[] = [];
  const close = vi.fn();
  const instance = `rhythm-${crypto.randomUUID()}`;
  saveViewState(instance, { pubkey: P, ...state });
  const { env } = profileSetup();
  const engine = env.engine as unknown as { open: unknown };
  engine.open = vi.fn((query: Query, h: SubHandlers) => {
    const window = vi.fn();
    opened.push({ query, h, window });
    return { window, visible() {}, close };
  });
  const el = document.createElement('div');
  const stop = mountRhythm(el, { ...env, instance });
  const last = () => opened.at(-1)!;
  const feed = async (
    rows: Row[],
    bottom: boolean,
    phase: 'cache' | 'live' | 'failed' = 'live',
  ) => {
    last().h.state?.({ phase, relaysAsked: 3, relaysAnswered: phase === 'live' ? 3 : 0 });
    last().h.rows(rows, true, bottom);
    await Promise.resolve();
  };
  const text = (selector: string) => el.querySelector(selector)?.textContent ?? '';
  return { el, opened, close, stop, last, feed, text };
}

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'UTC';
});
afterEach(() => {
  localStorage.clear();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe('Posting rhythm tab', () => {
  it('asks the person’s Posts for one header row and 200 notes', () => {
    const v = mount();
    expect(v.last().query).toMatchObject({ source: 'profile', pubkey: P, show: 'posts' });
    expect(v.last().window).toHaveBeenCalledWith('top', 0, 201);
    expect(v.text('.rhythm-head')).toBe('Asking relays…');
    expect(v.el.querySelectorAll('.rhythm-cell[data-l]')).toHaveLength(168 + 5);
    v.stop();
    expect(v.close).toHaveBeenCalled();
  });

  it('names the busiest hour and day and says what was counted, over which days, in which zone', async () => {
    const v = mount();
    await v.feed(notes(30, habit), true);
    expect(v.text('.rhythm-head')).toBe('Busiest hour 09:00–10:00Busiest day Sunday');
    expect(v.text('.rhythm-basis')).toBe(
      'Counted 30 of the latest posts your relays returned, 2026/08/02 – 2026/12/13. Hours are in this device’s time zone, UTC.',
    );
    expect(v.text('.rhythm-end')).toBe('Your relays returned nothing older.');
    expect(v.el.querySelector<HTMLElement>('[data-f="rhythm-older"]')?.hidden).toBe(true);
    const sunday9 = v.el.querySelectorAll<HTMLElement>('.rhythm-map .rhythm-cell')[9];
    expect(sunday9?.title).toBe('Sunday 09:00–10:00: 20');
    expect(v.el.querySelectorAll<HTMLElement>('.rhythm-map .rhythm-cell')[24 + 21]?.dataset.l).toBe(
      '2',
    );
    expect(sunday9?.dataset.l).toBe('4');
    const sums = [...v.el.querySelectorAll('.rhythm-sum')].map((s) => Number(s.textContent));
    expect(sums.reduce((a, b) => a + b, 0)).toBe(30);
    expect(v.el.querySelector('.rhythm-map')?.getAttribute('aria-label')).toContain(
      'Busiest day Sunday',
    );
  });

  it('names no peak when more than two places share the top', async () => {
    const v = mount();
    // 21 notes exactly a week apart at 09:00 on Sundays: one hour, one day.
    await v.feed(
      notes(21, (i) => SUNDAY_9 - i * 7 * 24 * HOUR),
      true,
    );
    expect(v.text('.rhythm-head')).toBe('Busiest hour 09:00–10:00Busiest day Sunday');
    // Two places sharing the top are both named.
    await v.feed(
      notes(20, (i) => (i < 10 ? habit(i) : habit(i + 10))),
      true,
    );
    expect(v.text('.rhythm-head')).toBe(
      'Busiest hour 09:00–10:00 and 21:00–22:00Busiest day Sunday and Monday',
    );
    // 24 notes, one per hour over one day: every hour ties, so no hour is named; one day still leads.
    await v.feed(
      notes(24, (i) => SUNDAY_9 - 9 * HOUR + i * HOUR),
      true,
    );
    expect(v.text('.rhythm-head')).toBe('Busiest day Sunday');
    // 28 notes, one every 6 hours over a week: every day and every slot ties.
    await v.feed(
      notes(28, (i) => SUNDAY_9 - i * 6 * HOUR),
      true,
    );
    expect(v.text('.rhythm-head')).toBe('No hour or day stands out.');
  });

  it('keeps few notes honest: no peaks, a plain line, and the reading line until relays settle', async () => {
    const v = mount();
    await v.feed(notes(5), false, 'cache');
    expect(v.text('.rhythm-head')).toBe('Asking relays…');
    expect(v.text('.rhythm-end')).toBe('Reading older ones from relays…');
    await v.feed(notes(5), true);
    expect(v.text('.rhythm-head')).toBe('Only a few so far, so the pattern may not mean much yet.');
    expect(v.el.querySelector('.rhythm-head')?.classList.contains('muted')).toBe(true);
    expect(v.text('.rhythm-basis')).toContain('Counted 5 of the latest posts');
  });

  it('says when nothing came, and when no relay could be reached', async () => {
    const empty = mount();
    await empty.feed([row(P)], true);
    expect(empty.text('.rhythm-head')).toBe('Your relays returned nothing to count.');
    expect(empty.text('.rhythm-basis')).toBe('');
    expect(empty.text('.rhythm-end')).toBe('');
    const failed = mount();
    await failed.feed([row(P)], true, 'failed');
    expect(failed.text('.rhythm-head')).toBe('No relay could be reached.');
  });

  it('widens a full window by 200 up to 800, then says the cap', async () => {
    const v = mount();
    await v.feed(notes(200), false);
    const older = v.el.querySelector<HTMLButtonElement>('[data-f="rhythm-older"]')!;
    expect(older.hidden).toBe(false);
    expect(v.text('.rhythm-end')).toBe('');
    older.click();
    expect(v.last().window).toHaveBeenLastCalledWith('top', 0, 401);
    // Restored from the tab's state, the wider window is asked again.
    const again = mount({ size: 800 });
    expect(again.last().window).toHaveBeenCalledWith('top', 0, 801);
    await again.feed(notes(800), false);
    expect(again.el.querySelector<HTMLElement>('[data-f="rhythm-older"]')?.hidden).toBe(true);
    expect(again.text('.rhythm-end')).toBe('At most 800 are counted.');
  });

  it('switches what is counted, starting again at 200 and keeping the choice with the tab', async () => {
    const v = mount({ size: 400 });
    await v.feed(notes(30), true);
    v.el.querySelector<HTMLButtonElement>('[data-f="rhythm-all"]')!.click();
    expect(v.close).toHaveBeenCalled();
    expect(v.last().query.show).toBe('all');
    expect(v.last().window).toHaveBeenCalledWith('top', 0, 201);
    expect(v.el.querySelector('[data-f="rhythm-all"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(v.text('.rhythm-basis')).toBe('');
    await v.feed(notes(30), true);
    expect(v.text('.rhythm-basis')).toContain('public events of every kind');
    const reopened = mount({ kind: 'replies' });
    expect(reopened.last().query.show).toBe('replies');
  });

  it('opens from the profile’s More menu with the person and a named title', () => {
    setLang('en');
    const { env } = profileSetup();
    document.body.append(env.layer);
    const header = renderProfile(row(P), env);
    header.querySelector<HTMLButtonElement>('.pbtns .icon')!.click();
    const item = [...env.layer.querySelectorAll<HTMLButtonElement>('.menu button')].find(
      (b) => b.textContent === 'Posting rhythm',
    );
    item!.click();
    expect(env.open).toHaveBeenCalledWith('rhythm', {
      pubkey: P,
      title: 'Komorebi · Posting rhythm',
    });
    env.layer.remove();
  });

  it('has every word in Japanese too', async () => {
    const v = mount();
    setLang('ja');
    await v.feed(notes(30, habit), true);
    expect(v.text('.rhythm-head')).toContain('いちばん多い曜日 日曜');
    expect(v.text('.rhythm-basis')).toContain('最近の投稿30件');
  });
});
