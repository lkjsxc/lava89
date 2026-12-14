// The `calendar` source in the mock world: explicitly mock view models, never injected into the real engine.
// Times are relative to the world's clock, so the Upcoming and Past sections always have something to show.
import type { CalendarRow, RsvpStatus } from '../calendar-types.ts';
import type { Query } from '../protocol.ts';
import { byHandle, FOLLOWING, SELF } from './people.ts';
import type { World } from './world.ts';

const H = 3_600_000;
const DAY = 24 * H;
type When =
  | { readonly days: number; readonly length?: number } // date-based: local days from today
  | { readonly hours: number; readonly length?: number; readonly tz?: string }; // time-based, from now
type Spec = {
  readonly by: string;
  readonly d: string;
  readonly title?: string;
  readonly when: When;
  readonly place?: readonly string[];
  readonly geo?: { readonly lat: number; readonly lon: number };
  readonly tags?: readonly string[];
  readonly people?: readonly (readonly [string, string?])[];
  readonly summary?: string;
  readonly text?: string;
  readonly answers?: readonly (readonly [string, RsvpStatus])[];
};
const SPECS: readonly Spec[] = [
  {
    by: 'aoi',
    d: 'tokyo-12',
    title: 'Nostr Tokyo meetup #12',
    when: { hours: 74, length: 2.5, tz: 'Asia/Tokyo' },
    place: ['Shibuya, Tokyo (8F lounge)'],
    geo: { lat: 35.65803, lon: 139.70357 },
    tags: ['nostr', 'tokyo'],
    people: [['taro', 'host'], ['kenji', 'speaker'], ['mio']],
    summary: 'Short talks, then an open table. Bring a laptop if you want to try a relay.',
    text: 'Short talks, then an open table.\n\nTalks: relay lists in practice (kenji), what changed in our client this year (taro).\n\nThe lounge closes at 22:00.',
    answers: [
      ['taro', 'accepted'],
      ['kenji', 'accepted'],
      ['mio', 'tentative'],
      ['lena', 'declined'],
      ['sakura', 'accepted'],
      ['ichiro', 'tentative'],
      ['akane', 'accepted'],
    ],
  },
  {
    by: 'marco',
    d: 'relay-ops',
    title: 'Relay operators call',
    when: { hours: 27, length: 1, tz: 'Europe/Berlin' },
    place: ['https://meet.example/relay-ops'],
    tags: ['relays'],
    summary: 'Monthly call: spam filters, storage costs, NIP-11 limits.',
  },
  {
    by: 'lena',
    d: 'hack-winter',
    title: 'Winter Nostr hackathon',
    when: { days: 13, length: 4 },
    place: ['Berlin'],
    tags: ['hackathon'],
    summary: 'Four days of building, no talks.',
  },
  {
    by: 'sakura',
    d: 'studio',
    title: 'Open studio day',
    when: { days: 0 },
    place: ['Kyoto'],
    summary: 'Drop in any time.',
  },
  {
    by: 'sam',
    d: 'ln-workshop',
    title: 'Lightning workshop',
    when: { hours: -0.5, length: 2 },
    place: ['https://stream.example/ln'],
    summary: 'Hands-on: open a channel, send a zap.',
  },
  {
    by: 'komorebi',
    d: 'reading',
    title: 'Reading circle: NIP-52',
    when: { hours: 220, length: 1.5 },
    place: ['Online'],
  },
  {
    by: 'akane',
    d: 'long',
    title: '冬の夜にノストラーみんなで集まってゆっくり話す会（とても長いタイトルの例）',
    when: { days: 6 },
    place: ['大阪・梅田の喫茶店（二階）'],
    tags: ['ノストラ'],
  },
  { by: 'ada', d: 'untitled', when: { hours: 150 } },
  {
    by: 'mio',
    d: 'swap',
    title: 'Year-end note swap',
    when: { hours: -120, length: 2 },
    place: ['Online'],
  },
  {
    by: 'hiroshi',
    d: 'design',
    title: 'Bitcoin design meetup',
    when: { days: -20, length: 2 },
    place: ['Fukuoka'],
  },
];

const answers = new WeakMap<World, Map<string, RsvpStatus>>(); // bound: one answer per mock event and world
const mine = (w: World): Map<string, RsvpStatus> => {
  let m = answers.get(w);
  if (!m) answers.set(w, (m = new Map()));
  return m;
};
export const mockRsvp = (w: World, address: string, status: RsvpStatus): boolean =>
  rows(w, '').some((r) => r.address === address) && (mine(w).set(address, status), true);

const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function schedule(base: number, when: When): CalendarRow['schedule'] {
  if ('days' in when) {
    const day = new Date(base);
    day.setDate(day.getDate() + when.days);
    const end = new Date(day);
    end.setDate(end.getDate() + (when.length ?? 1));
    return { k: 'date', start: iso(day), ...(when.length ? { end: iso(end) } : {}) };
  }
  const start = Math.floor((base + when.hours * H) / 900_000) * 900_000;
  return {
    k: 'time',
    start,
    ...(when.length ? { end: start + when.length * H } : {}),
    ...(when.tz ? { startTz: when.tz } : {}),
  };
}

function rows(w: World, me: string, detail?: string): CalendarRow[] {
  return SPECS.map((s, i): CalendarRow => {
    const author = (s.by === 'komorebi' ? SELF : byHandle(s.by)).author;
    const address = `${'days' in s.when ? 31922 : 31923}:${author.pubkey}:${s.d}`;
    const one = detail === address || detail === `naddr1mock${s.d}`;
    const my = me ? mine(w).get(address) : undefined;
    const list = [
      ...(my ? [{ author: SELF.author, status: my }] : []),
      ...(s.answers ?? []).map(([h, status]) => ({ author: byHandle(h).author, status })),
    ].map((a, j) => ({ ...a, at: w.base - j * H }));
    const count = (st: RsvpStatus) => list.filter((a) => a.status === st).length;
    return {
      kind: 'calendarEvent',
      key: `mock-cal-${i}`,
      address,
      naddr: `naddr1mock${s.d}`,
      author,
      at: w.base - (i + 1) * DAY,
      ...(s.title ? { title: s.title } : {}),
      schedule: schedule(w.base, s.when),
      people: s.people?.length ?? 0,
      ...(s.place
        ? {
            locations: s.place.map((text) =>
              text.startsWith('https://') ? { text, url: text } : { text },
            ),
          }
        : {}),
      ...(s.geo ? { geo: s.geo } : {}),
      ...(s.tags ? { hashtags: s.tags } : {}),
      ...(me && author.pubkey === me ? { mine: true } : {}),
      ...(!one && (s.summary ?? s.text) ? { blurb: s.summary ?? s.text?.split('\n')[0] } : {}),
      ...(one
        ? {
            ...(s.summary ? { summary: s.summary } : {}),
            ...(s.text ? { description: s.text } : {}),
            participants: (s.people ?? []).map(([h, role]) => ({
              author: byHandle(h).author,
              ...(role ? { role } : {}),
            })),
            rsvp: {
              accepted: count('accepted'),
              tentative: count('tentative'),
              declined: count('declined'),
              answers: list,
            },
            ...(my ? { myRsvp: my } : {}),
          }
        : {}),
    };
  });
}

export function mockCalendar(w: World, q: Query): CalendarRow[] {
  const me = q.account ?? '';
  if (q.ref) return rows(w, me, q.ref).filter((r) => r.address === q.ref || r.naddr === q.ref);
  const all = rows(w, me);
  if (q.show === 'following') return me ? all.filter((r) => FOLLOWING.has(r.author.pubkey)) : [];
  return all;
}
