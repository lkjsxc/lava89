import { afterEach, expect, it } from 'vitest';
import { GAP, LABEL_LINE, lensMarks, planMarks, snap } from '../src/views/time-marks.ts';
import { timePreview } from '../src/views/time-preview.ts';
import {
  dayRank,
  hourRank,
  markSize,
  markTone,
  minuteRank,
  monthRank,
  rulerSpans,
  type Span,
  YEAR_RANK,
} from '../src/views/time-ruler.ts';
import { timeScale } from '../src/views/time-scale.ts';

const zone = process.env.TZ;
const inZone = (tz: string): void => void (process.env.TZ = tz);
afterEach(() => void (process.env.TZ = zone));

const H = 3_600_000;
const D = 24 * H;
const M = 60_000;
const newer = (at: number, i: number) => ({ kind: 'dm' as const, key: String(i), at });
const shape = (times: readonly number[]) => timePreview(times.map(newer), Infinity);
const children = (spans: readonly Span[]): Span[] => spans.flatMap((s) => s.children);
const from = (times: readonly number[], height: number, wide = true) => {
  const { months, days, clock } = shape(times);
  const years = rulerSpans(timeScale(months, height), days, clock);
  return planMarks(years, height, wide);
};

it('puts the local new year above its older UTC month and merges a local day across two bands', () => {
  inZone('Asia/Tokyo');
  const late = Date.UTC(2026, 11, 31, 16); // 2027/01/01 01:00 JST, still the UTC December
  const { months, days, clock } = shape([
    Date.UTC(2027, 0, 1, 5),
    late,
    Date.UTC(2026, 11, 31, 10),
    Date.UTC(2026, 11, 30, 10),
  ]);
  const bands = timeScale(months, 600);
  const years = rulerSpans(bands, days, clock);
  const firstDay = children(children(years))[0]!;
  expect(years.map((s) => s.text)).toEqual(['2027', '2026']);
  expect(firstDay).toMatchObject({ text: '01/01', y: 0 });
  expect(firstDay.children.map((h) => h.text)).toEqual(['14:00', '01:00']);
  expect(firstDay.children[1]?.place).toEqual({ month: Date.UTC(2026, 11, 1), offset: 0 });
  expect(firstDay.end).toBeGreaterThan(bands[1]!.y);
});

it('keeps finer labels below a year or month boundary at every pixel offset', () => {
  // Post 482461: 2026 began at a fractional pixel, its first month rounded to just under the gap, and all of 2026
  // went blank. Sweep the notes above the boundary and the rail's height.
  for (const [tz, boundary] of [
    ['Asia/Tokyo', Date.UTC(2026, 11, 31, 15)],
    ['UTC', Date.UTC(2027, 0, 1)],
    ['Asia/Tokyo', Date.UTC(2026, 10, 30, 15)],
    ['UTC', Date.UTC(2026, 11, 1)],
  ] as const) {
    inZone(tz);
    for (let fresh = 1; fresh <= 20; fresh++)
      for (const height of [500, 617, 640]) {
        const plan = from(
          [
            ...Array.from({ length: fresh }, (_, i) => boundary + (fresh - i) * 2 * M),
            ...Array.from({ length: 120 - fresh }, (_, i) => boundary - (i * 4 + 1) * M),
          ],
          height,
        );
        const older = plan.labels.filter((l) => !l.major && l.y > 0 && l.key < boundary);
        const clocks = plan.labels.filter((l) => /:/.test(l.text) && l.key < boundary);
        const at = `${tz} ${fresh} above, ${height}px`;
        expect(older.length, at).toBeGreaterThan(5);
        expect(clocks.at(-1)?.centre, at).toBeGreaterThan(height * 0.8);
      }
  }
});

it('keeps the two occurrences of the repeated local hour in a fall-back day', () => {
  inZone('America/New_York');
  const { months, days, clock } = shape([
    Date.UTC(2026, 10, 1, 6, 42), // EST
    Date.UTC(2026, 10, 1, 5, 42), // EDT
  ]);
  const years = rulerSpans(timeScale(months, 600), days, clock);
  const daily = children(children(years));
  expect(daily).toHaveLength(1);
  const hours = children(daily);
  expect(hours.map((h) => h.text)).toEqual(['01:40', '01:40']);
  expect(hours[0]!.key - hours[1]!.key).toBe(H);
});

it('recurses through a dense local day to hours, quarters and five-minute marks if the pixels allow', () => {
  inZone('UTC');
  // One week within one year and month. Nearly all notes are in today's two busiest hours.
  const start = Date.UTC(2026, 10, 20, 20, 59);
  const busy = Array.from({ length: 120 }, (_, i) => start - i * M);
  const sparse = Array.from({ length: 6 }, (_, i) => start - (i + 1) * D);
  const plan = from([...busy, ...sparse], 800);
  const levels = new Set(plan.labels.map((l) => l.level));
  expect(levels).toEqual(new Set(['year', 'month', 'day', 'hour', 'quarter', 'five']));
  expect(plan.labels.filter((l) => l.major).map((l) => l.text)).toEqual(['2026']);
  expect(plan.labels.filter((l) => l.level === 'five').every((l) => l.y < 760)).toBe(true);
  const clockLabels = plan.labels.map((l) => l.text).filter((text) => /^\d\d:\d\d$/.test(text));
  expect(clockLabels).toEqual([...new Set(clockLabels)].sort().reverse());
  for (let i = 1; i < plan.labels.length; i++)
    expect(plan.labels[i]!.centre - plan.labels[i - 1]!.centre).toBeGreaterThanOrEqual(14);
  for (let i = 1; i < plan.dots.length; i++) {
    const [a, b] = [plan.dots[i - 1]!, plan.dots[i]!];
    expect(b.y - a.y).toBeGreaterThanOrEqual((a.size + b.size) / 2 + 2);
  }
  expect(from([...busy, ...sparse], 70).labels.some((l) => l.level === 'five')).toBe(false);
});

it('dates a run of quiet days below a busy day, each shorter than a label line, with air between', () => {
  inZone('UTC');
  // The lived-in shape of Post 233956: today's 500 notes, then 1-15 December at eight notes a day.
  const now = Date.UTC(2026, 11, 16, 8, 38);
  const today = Array.from({ length: 500 }, (_, i) => now - i * M);
  const quiet = Array.from({ length: 120 }, (_, i) => Date.UTC(2026, 11, 15, 21) - i * 3 * H);
  for (const [height, least] of [
    [800, 3],
    [330, 1],
  ] as const) {
    const plan = from([...today, ...quiet], height);
    const days = plan.labels.filter(
      (l) => l.level === 'day' && l.place.month === Date.UTC(2026, 11),
    );
    expect(days.length).toBeGreaterThanOrEqual(least);
    for (const l of days) {
      expect(l.end - l.y).toBeLessThan(LABEL_LINE);
      expect(l.centre).toBe(l.y + LABEL_LINE / 2);
    }
    const loose = plan.labels.filter((l) => !l.major);
    for (let i = 1; i < loose.length; i++)
      expect(loose[i]!.centre - loose[i - 1]!.centre).toBeGreaterThan(22 - 1e-6);
  }
});

it('offers one more unit around the held grip without moving resting labels', () => {
  inZone('UTC');
  const start = Date.UTC(2026, 10, 20, 20, 59);
  const times = Array.from({ length: 360 }, (_, i) => start - i * M);
  const plan = from(times, 230);
  const around = lensMarks(plan, 110, 230);
  expect(around.length).toBeGreaterThan(0);
  expect(around.every((l) => Math.abs(l.centre - 110) <= 48)).toBe(true);
  expect(
    around.every((l) => plan.frontier.some((s) => s.key === l.key && s.level === l.level)),
  ).toBe(true);
  for (const l of around) expect(plan.labels).not.toContainEqual(l);
});

it('shows only years and month ticks at rest on a narrow rail', () => {
  inZone('UTC');
  const start = Date.UTC(2026, 10, 2, 12);
  const plan = from([start, start - 3 * D], 800, false);
  expect(plan.labels.map((l) => l.text)).toEqual(['2026']);
  expect(plan.dots).toHaveLength(2);
  expect(lensMarks(plan, 40, 800).map((l) => l.level)).toEqual(['month']);
});

it('preserves sparse archive years without showing UTC fallback months as local labels', () => {
  inZone('UTC');
  const start = Date.UTC(2026, 10, 20);
  const times = [
    ...Array.from({ length: 300 }, (_, i) => start - i * H),
    ...Array.from({ length: 36 }, (_, i) => Date.UTC(2025, 9 - i, 15)),
  ];
  const { months, days, clock } = shape(times);
  const recent = days.filter((d) => d.at >= Date.UTC(2026, 10, 1));
  const plan = planMarks(rulerSpans(timeScale(months, 800), recent, clock), 800, true);
  const labels = plan.labels.map((l) => l.text);
  for (const year of ['2025', '2024', '2023']) expect(labels).toContain(year);
  expect(plan.labels.some((l) => l.coarse)).toBe(false);
  expect(plan.dots.length).toBeGreaterThan(plan.labels.length);
});

it('uses a label centre for snap, and bounds the planning time for a long retained history', () => {
  const now = Date.UTC(2026, 10, 20);
  const times = Array.from({ length: 4000 }, (_, i) => now - Math.floor(i / 10) * D - (i % 10) * H);
  const { months, days, clock } = shape(times);
  const bands = timeScale(months, 900);
  // The fastest of 20 plans: a busy shared host stretches the mean, not what one plan costs.
  let fastest = Infinity;
  for (let i = 0; i < 20; i++) {
    const begin = performance.now();
    planMarks(rulerSpans(bands, days, clock), 900, true);
    fastest = Math.min(fastest, performance.now() - begin);
  }
  expect(fastest).toBeLessThan(12);
  const label = planMarks(rulerSpans(bands, days, clock), 900, true).labels[3]!;
  expect(snap([label], label.centre + 6)?.place).toEqual(label.place);
  expect(snap([label], label.centre + 7)).toBeUndefined();
});

const ladder = [
  minuteRank(5),
  minuteRank(10),
  minuteRank(45),
  minuteRank(30),
  hourRank(9),
  hourRank(18),
  hourRank(12),
  hourRank(0),
  dayRank(21),
  monthRank(5),
  monthRank(10),
  monthRank(1),
  YEAR_RANK,
];

it('ranks rounder boundaries in one ladder from five minutes to years', () => {
  expect(ladder).toEqual(Array.from({ length: 13 }, (_, rank) => rank));
  expect(minuteRank(0)).toBe(hourRank(9));
  expect(hourRank(0)).toBe(dayRank(14));
  expect(dayRank(1)).toBe(monthRank(5));
  expect(minuteRank(15)).toBe(minuteRank(45));
  expect(dayRank(31)).toBe(dayRank(2));
  expect(dayRank(11)).toBeGreaterThan(dayRank(12));
});

it('darkens and enlarges every rank, inside the label line and the label column', () => {
  for (const rank of ladder.slice(1)) {
    expect(markTone(rank)).toBeGreaterThan(markTone(rank - 1));
    expect(markSize(rank)).toBeGreaterThan(markSize(rank - 1));
  }
  expect([markTone(0), markTone(YEAR_RANK)]).toEqual([50, 92]);
  expect([markSize(0), markSize(YEAR_RANK)]).toEqual([9, 12]);
  // Steps of a quarter pixel are exact in CSS and keep each unit's plain label apart from the last.
  expect([hourRank(9), dayRank(14), monthRank(5)].map(markSize)).toEqual([10, 10.75, 11.25]);
  // Every size fits the one line box that the 14px between centres was planned for.
  expect(markSize(YEAR_RANK)).toBeLessThanOrEqual(LABEL_LINE);
  expect(GAP).toBeGreaterThan(LABEL_LINE);
  // The rail's paper is 36px wide left of the ticks (56px rail, labels 20px from its right edge). Tabular
  // digits advance at most 0.62em and a slash or colon 0.4em in the interface fonts; a 600 year digit 0.66em.
  const column = 36;
  expect((4 * 0.62 + 0.4) * markSize(monthRank(1))).toBeLessThanOrEqual(column);
  expect(4 * 0.66 * markSize(YEAR_RANK)).toBeLessThanOrEqual(column);
});

it('gives each placed label and tick the rank of its own boundary', () => {
  const plan = from(
    [new Date(2026, 0, 1, 0, 30).getTime(), new Date(2025, 5, 14, 9, 5).getTime()],
    900,
  );
  const rank = (text: string, level: string) =>
    plan.labels.find((l) => l.text === text && l.level === level)?.rank;
  expect(rank('2026', 'year')).toBe(YEAR_RANK);
  expect(rank('01/01', 'month')).toBe(monthRank(1));
  expect(rank('06/14', 'month')).toBe(monthRank(6));
  expect(rank('00:30', 'hour')).toBe(hourRank(0));
  expect(rank('09:05', 'hour')).toBe(hourRank(9));
  const sizes = plan.labels.map((l) => markSize(l.rank));
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(9);
  expect(Math.max(...sizes)).toBe(12);
  expect(plan.dots.every((d) => d.rank >= 0 && d.rank <= YEAR_RANK)).toBe(true);
});
