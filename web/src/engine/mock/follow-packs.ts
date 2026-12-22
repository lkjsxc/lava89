// The `follow-packs` source and pack members in the mock world: explicitly mock view models, never injected into the
// real engine. Like the engine, the newest first, packs by muted people left out, `following` only by follows.
import type { FollowManyAction, FollowPackRow } from '../follow-pack-types.ts';
import type { PersonRow, Query } from '../protocol.ts';
import { photo } from './art.ts';
import type { Core } from './engine.ts';
import { byHandle } from './people.ts';
import { named } from './petnames.ts';
import { personRow } from './rows.ts';
import type { World } from './world.ts';

type Spec = readonly [
  author: string,
  d: string,
  title: string,
  hours: number,
  members: readonly string[],
  description?: string,
  hue?: number,
];
const SPECS: readonly Spec[] = [
  [
    'aoi',
    'tokyo-photo',
    '東京の写真を撮る人たち',
    2,
    ['mio', 'sakura', 'hiroshi', 'yuki', 'akane', 'marco', 'kenji'],
    '街角、朝の光、雨の日の駅。東京で写真を撮って Nostr に載せている人を集めました。',
    200,
  ],
  [
    'lena',
    'nostr-devs',
    'People building Nostr clients and relays',
    9,
    ['ada', 'sam', 'devbot', 'priya', 'ichiro', 'marco', 'hiroshi', 'komorebi'],
    'Client and relay authors who post about what they ship, with the occasional bug hunt.',
    30,
  ],
  [
    'taro',
    'morning-walk',
    '朝の散歩クラブ',
    30,
    ['aoi', 'kenji', 'mio', 'yuki', 'akane', 'sakura', 'hiroshi', 'priya', 'marco', 'ichiro'],
  ],
  [
    'priya',
    'relay-ops',
    'Relay operators',
    52,
    ['sam', 'marco', 'lena', 'ichiro'],
    'They run public relays and share uptime notes.',
    150,
  ],
  [
    'yuki',
    'long',
    'A pack with a very long title to see how the card cuts it when the tile is narrow and the words keep going',
    120,
    ['priya', 'marco', 'hiroshi'],
    'A description long enough to need more than two lines on a narrow tile, so the card shows how it stops: it names the people, says why they are worth following, and goes on a little more than it needs to.',
  ],
];

const hex = (n: number): string => n.toString(16).padStart(64, 'f');
const address = (s: Spec): string => `39089:${byHandle(s[0]).author.pubkey}:${s[1]}`;

function row(w: World, s: Spec, i: number, me: string): FollowPackRow {
  const [author, , title, hours, members, description, hue] = s;
  const keys = members.map((m) => byHandle(m).author.pubkey);
  return {
    kind: 'followPack',
    key: hex(i + 1),
    address: address(s),
    naddr: `naddr1mockpack${i}${'q'.repeat(40)}`,
    author: named(w, me, byHandle(author).author),
    title,
    ...(description ? { description } : {}),
    ...(hue === undefined ? {} : { image: photo(320, 320, hue) }),
    at: w.base - hours * 3_600_000,
    members: keys.length,
    followed: me ? keys.filter((k) => w.state.following.has(k)).length : 0,
    sample: members.slice(0, 6).map((m) => named(w, me, byHandle(m).author)),
    limited: false,
    ...(author === byHandle('komorebi').handle && me ? { mine: true as const } : {}),
  };
}

export const mutedPerson = (w: World, pubkey: string): boolean =>
  w.state.mutes.some((m) => m.k === 'person' && m.pubkey === pubkey);

/** Members in the pack's order; a muted member has `author.muted`, as on both engine read paths. */
function people(w: World, s: Spec, me: string): PersonRow[] {
  return s[4].map((m) => {
    const row = personRow(w, byHandle(m), me);
    return mutedPerson(w, row.author.pubkey)
      ? { ...row, author: { ...row.author, muted: true } }
      : row;
  });
}

export function followPacks(w: World, q: Query): FollowPackRow[] {
  const me = q.account ?? '';
  return SPECS.flatMap((s, i) => {
    const author = byHandle(s[0]).author.pubkey;
    if (q.tag && q.tag !== address(s)) return [];
    if (!q.tag && q.show === 'following' && !(me && w.state.following.has(author))) return [];
    if (mutedPerson(w, author)) return [];
    // An exact read carries the whole membership for the account asked about, as the engine's does.
    const one = row(w, s, i, me);
    return [
      q.tag ? { ...one, membership: { account: me || null, people: people(w, s, me) } } : one,
    ];
  });
}

/** The `list` source for a pack's address: its members in order. Undefined for any other list. */
export function packMembers(w: World, q: Query): PersonRow[] | undefined {
  const spec = SPECS.find((s) => address(s) === q.tag);
  return spec && people(w, spec, q.account ?? '');
}

/** Refuses what the engine refuses: another revision, nonmembers, self, muted or already followed people. */
export function followMany(core: Core, me: string, a: FollowManyAction): boolean {
  const w = core.world;
  if (a.as === me && a.address === undefined && a.revision === undefined) {
    const people = a.pubkeys.filter((k) => !w.state.following.has(k));
    if (!people.length || people.some((k) => k === me || mutedPerson(w, k))) return false;
    for (const pubkey of people) w.state.following.add(pubkey);
    core.resync(undefined, true);
    return true;
  }
  const at = SPECS.findIndex((s) => address(s) === a.address);
  const spec = SPECS[at];
  if (a.as !== me || !spec || a.revision !== hex(at + 1)) return false;
  const members = new Set(spec[4].map((m) => byHandle(m).author.pubkey));
  const ok = (k: string) =>
    members.has(k) && k !== me && !mutedPerson(w, k) && !w.state.following.has(k);
  if (!a.pubkeys.length || a.pubkeys.length > 500 || !a.pubkeys.every(ok)) return false;
  for (const pubkey of a.pubkeys) core.world.state.following.add(pubkey);
  core.resync(undefined, true);
  return true;
}
