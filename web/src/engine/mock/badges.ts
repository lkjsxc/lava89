// The `badges` source in the mock world: explicitly mock view models, never injected into the real engine. Like the
// engine it lists only checked awards, marks a pinned badge without one as 'missing', and counts forged claims.
import type { BadgeHolderRow, BadgeRow, Query, Row } from '../protocol.ts';
import { byHandle, byPubkey, byRef, FOLLOWING, SELF } from './people.ts';

const MIN = 60_000;
const art = (glyph: string, hue: number): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><path d="M42 70 30 122l34-16 34 16-12-52z" fill="hsl(${hue} 45% 42%)"/><circle cx="64" cy="54" r="44" fill="hsl(${hue} 62% 52%)"/><circle cx="64" cy="54" r="36" fill="hsl(${hue} 70% 90%)"/><text x="64" y="56" font-size="38" font-family="sans-serif" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="hsl(${hue} 55% 28%)">${glyph}</text></svg>`,
  )}`;

type Spec = readonly [issuer: string, d: string, name: string, about: string, picture?: string];
const SPECS: readonly Spec[] = [
  [
    'aoi',
    'nostrasia-2026',
    'Nostrasia 2026',
    '東京会場に来てくれた人へ。ありがとう！',
    art('祭', 340),
  ],
  [
    'sam',
    'relay-gardener',
    'Relay Gardener',
    'Ran a public relay for a year without losing an event.',
    art('R', 150),
  ],
  [
    'marco',
    'bug-hunter',
    'Bug Hunter',
    'Reported a bug that got fixed in a release.',
    art('B', 20),
  ],
  ['komorebi', 'translator', '翻訳者', 'ドキュメントの日本語訳に参加した人。', art('訳', 210)],
  ['lena', 'first-zap', 'First Zap', 'Sent a first zap to someone else.', art('⚡', 45)],
  ['priya', 'mentor', 'Mentor', 'Helped ten newcomers set up their keys safely.', art('M', 100)],
  ['ichiro', 'early-adopter', 'Early Adopter', 'Joined before 2023.'],
  [
    'akane',
    'photo-walk',
    '写真散歩',
    '月例の写真散歩に参加。',
    'https://badges.invalid/photo-walk.png',
  ],
];

function badge(spec: Spec): BadgeRow {
  const [issuer, d, name, description, picture] = spec;
  const author = byHandle(issuer).author;
  const address = `30009:${author.pubkey}:${d}`;
  return {
    kind: 'badge',
    key: address,
    address,
    naddr: `naddr1mock${d.replace(/[^a-z0-9]/g, '')}`,
    identifier: d,
    issuer: author,
    defined: true,
    name,
    description,
    ...(picture ? { image: picture, thumb: picture } : {}),
  };
}
const BADGES = SPECS.map(badge);
const byD = (d: string): BadgeRow => BADGES.find((b) => b.identifier === d) ?? BADGES[0]!;
const people = (...handles: string[]) => handles.map((h) => byHandle(h).author);

/** Who holds what, newest award first: [badge, holder handles, minutes ago]. */
const AWARDS: readonly (readonly [string, readonly string[], number])[] = [
  ['first-zap', ['kenji', 'mio', 'yuki'], 14],
  ['nostrasia-2026', ['komorebi', 'taro', 'lena', 'sam', 'hiroshi'], 95],
  ['bug-hunter', ['komorebi', 'ada'], 300],
  ['mentor', ['aoi', 'sakura'], 900],
  ['relay-gardener', ['komorebi', 'devbot'], 2900],
  ['photo-walk', ['aoi', 'akane'], 4300],
];
/** A person's profile list (pinned, in order) and which pins have no checked award. */
const PINNED: Record<string, readonly string[]> = {
  komorebi: ['nostrasia-2026', 'relay-gardener', 'translator'],
  aoi: ['mentor', 'photo-walk'],
};
const MISSING = new Set(['komorebi:translator']);
const REFUSED: Record<string, number> = { komorebi: 1 };

function held(base: number, handle: string): BadgeRow[] {
  const pins = PINNED[handle] ?? [];
  const awarded = AWARDS.filter(([, who]) => who.includes(handle));
  const when = (d: string) => awarded.find(([b]) => b === d)?.[2];
  const pinned = pins.map((d, place): BadgeRow => {
    const minutes = when(d);
    const missing = MISSING.has(`${handle}:${d}`) || minutes === undefined;
    return {
      ...byD(d),
      pinned: place,
      status: missing ? 'missing' : 'verified',
      ...(missing ? {} : { awardId: `mock-award-${d}`, awardedAt: base - minutes! * MIN }),
    };
  });
  const rest = awarded
    .filter(([d]) => !pins.includes(d))
    .map(
      ([d, , minutes]): BadgeRow => ({
        ...byD(d),
        status: 'verified',
        awardId: `mock-award-${d}`,
        awardedAt: base - minutes * MIN,
      }),
    );
  return [...pinned, ...rest];
}

function listed(base: number, following: boolean): BadgeRow[] {
  const rows = AWARDS.flatMap(([d, who, minutes]): BadgeRow[] => {
    const holders = who
      .map((h) => byHandle(h).author)
      .filter((a) => !following || FOLLOWING.has(a.pubkey));
    if (!holders.length) return [];
    return [
      {
        ...byD(d),
        holders: holders.length,
        recent: holders.slice(0, 5),
        awardedAt: base - minutes * MIN,
      },
    ];
  });
  if (!following) rows.splice(3, 0, { ...byD('early-adopter'), holders: 0, recent: [] });
  return rows;
}

function holders(base: number, d: string): Row[] {
  const award = AWARDS.find(([b]) => b === d);
  const who = award ? people(...award[1]) : [];
  const rows: BadgeHolderRow[] = who.map((person, i) => ({
    kind: 'badge-holder',
    key: `holder:${person.pubkey}`,
    at: base - ((award?.[2] ?? 0) + i * 40) * MIN,
    person,
    awardId: `mock-award-${d}-${i}`,
  }));
  return [{ ...byD(d), holders: rows.length }, ...rows];
}

export function badgeRows(base: number, q: Query): Row[] {
  const ref = (q.ref ?? q.tag ?? '').replace(/^nostr:/, '');
  const named = BADGES.find((b) => b.address === ref || b.naddr === ref);
  if (named) return holders(base, named.identifier);
  if (ref.startsWith('naddr1') || ref.startsWith('30009:')) return [];
  const person = q.pubkey ? byPubkey(q.pubkey) : ref ? byRef(ref) : undefined;
  if (person) return held(base, person.handle);
  if (q.pubkey || ref) return [];
  if (q.show === 'mine')
    return q.account ? held(base, byPubkey(q.account)?.handle ?? SELF.handle) : [];
  if (q.show === 'following') return q.account ? listed(base, true) : [];
  return listed(base, false);
}

/** `SubState.badges` on a person's view: the forged claims the engine would have left out. */
export function badgeStateOf(q: Query): { badges?: { refused: number } } {
  if (q.source !== 'badges' || q.tag || q.ref?.startsWith('naddr1')) return {};
  const handle = q.pubkey
    ? byPubkey(q.pubkey)?.handle
    : q.ref
      ? byRef(q.ref)?.handle
      : q.show === 'mine' && q.account
        ? byPubkey(q.account)?.handle
        : undefined;
  return handle ? { badges: { refused: REFUSED[handle] ?? 0 } } : {};
}
