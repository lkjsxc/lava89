// The `live` and `stream` sources in the mock world: explicitly mock view models, never injected into the real
// engine. Every state the engine files a stream under appears once at least, and the first stream has a chat.
import type { LiveChatRow, LiveRow, Query, Row } from '../protocol.ts';
import { photo } from './art.ts';
import { byHandle, byPubkey } from './people.ts';
import type { World } from './world.ts';

const MIN = 60_000;
type Spec = {
  readonly d: string;
  readonly host: string;
  readonly title: string;
  readonly state: LiveRow['state'];
  /** Minutes before now of the last update (negative: a planned start in the future). */
  readonly ago: number;
  readonly startsIn?: number;
  readonly viewers?: number;
  readonly topics?: readonly string[];
  readonly people?: readonly string[];
  /** Distinct named participants besides the host, as the engine counts them beyond the six faces. */
  readonly participants?: number;
  readonly summary?: string;
  readonly hue?: number;
  readonly recording?: boolean;
  readonly mp4?: boolean;
  /** Published by someone else, who names `host` without (claimed) or with (proven) the host's own signature. */
  readonly via?: { readonly handle: string; readonly proof: 'claimed' | 'proven' };
};
const SPECS: readonly Spec[] = [
  {
    d: 'lofi',
    host: 'aoi',
    title: 'Morning lo-fi radio ☕',
    state: 'live',
    ago: 2,
    startsIn: -95,
    viewers: 128,
    topics: ['music', 'lofi'],
    people: ['taro', 'mio', 'kenji', 'lena', 'sakura', 'yuki'],
    participants: 47,
    hue: 200,
    summary: 'Slow beats for a slow morning. Requests in chat.',
  },
  {
    d: 'wasm',
    host: 'ada',
    title: 'Rust in a Worker: porting the relay pool to WebAssembly, live',
    state: 'live',
    ago: 6,
    startsIn: -40,
    viewers: 42,
    topics: ['rust', 'wasm', 'nostr'],
    people: ['kenji', 'lena'],
    hue: 20,
    via: { handle: 'sam', proof: 'claimed' },
  },
  {
    d: 'dokusho',
    host: 'komorebi',
    title: '夜の読書会 #12「冬の本」',
    state: 'live',
    ago: 9,
    viewers: 9,
    topics: ['読書'],
    hue: 150,
    mp4: true,
  },
  {
    d: 'relay-qa',
    host: 'marco',
    title: 'Relay operators Q&A',
    state: 'planned',
    ago: 30,
    startsIn: 180,
    topics: ['relays'],
    hue: 260,
  },
  {
    d: 'oekaki',
    host: 'sakura',
    title: 'お絵描き配信：年賀状のイラスト',
    state: 'planned',
    ago: 60,
    startsIn: 1500,
    hue: 330,
  },
  {
    d: 'weekend',
    host: 'kenji',
    title: 'Weekend build stream',
    state: 'quiet',
    ago: 320,
    startsIn: -400,
    topics: ['buildinpublic'],
    hue: 40,
  },
  {
    d: 'office',
    host: 'priya',
    title: 'NIP-53 office hours',
    state: 'ended',
    ago: 2900,
    recording: true,
    topics: ['nostr', 'nips'],
    hue: 280,
  },
  { d: 'jam', host: 'taro', title: 'Late-night jam', state: 'ended', ago: 4400, hue: 10 },
];
const address = (s: Spec): string =>
  `30311:${byHandle(s.via?.handle ?? s.host).author.pubkey}:${s.d}`;

function row(w: World, s: Spec): LiveRow {
  const host = byHandle(s.host).author;
  return {
    kind: 'live',
    key: `live:${address(s)}`,
    address: address(s),
    naddr: `naddr1mock${s.d}`,
    title: s.title,
    ...(s.summary ? { summary: s.summary } : {}),
    ...(s.hue !== undefined ? { image: photo(1280, 720, s.hue) } : {}),
    ...(s.state !== 'ended'
      ? { streaming: `https://stream.example/${s.d}/${s.mp4 ? 'live.mp4' : 'index.m3u8'}` }
      : {}),
    ...(s.recording ? { recording: `https://stream.example/${s.d}/recording.mp4` } : {}),
    status: s.state === 'quiet' ? 'live' : s.state,
    state: s.state,
    ...(s.startsIn !== undefined ? { starts: w.base + s.startsIn * MIN } : {}),
    ...(s.state === 'ended' ? { ends: w.base - s.ago * MIN } : {}),
    updatedAt: w.base - Math.max(0, s.ago) * MIN,
    ...(s.viewers !== undefined ? { viewers: s.viewers } : {}),
    host,
    hostProof: s.via?.proof ?? 'publisher',
    ...(s.via ? { publisher: byHandle(s.via.handle).author } : {}),
    people: (s.people ?? []).map((p) => byHandle(p).author),
    ...(s.people?.length ? { participantCount: s.participants ?? s.people.length } : {}),
    topics: s.topics ?? [],
    own: false,
  };
}

const CHAT: readonly (readonly [handle: string, minutes: number, text: string])[] = [
  ['mio', 1, '☕☕'],
  ['sam', 3, 'this track is so good, what is it?'],
  ['taro', 4, 'おはようございます！今日もよろしく'],
  [
    'lena',
    7,
    'A longer message to see how the chat wraps in a narrow tile when someone has a lot to say about the music.',
  ],
  ['kenji', 12, 'gm'],
];
/** Messages sent from this mock session, per stream; bound: 50 each, as a short chat. */
const said = new Map<string, LiveChatRow[]>();

function chat(w: World, at: string): LiveChatRow[] {
  const base =
    at === address(SPECS[0]!)
      ? CHAT.map(([who, minutes, text], i) => ({
          kind: 'live-chat' as const,
          key: `mock-live-chat-${i}`,
          id: `${'c'.repeat(60)}${String(i).padStart(4, '0')}`,
          at: w.base - minutes * MIN,
          author: byHandle(who).author,
          segments: [{ k: 'text' as const, text }],
          own: false,
        }))
      : [];
  return [...(said.get(at) ?? []), ...base];
}

/** A chat message the reader sent: drawn at once, newest first, as the engine's own echo would be. */
export function liveSay(at: string, text: string, me: string, now: number): string {
  const author = byPubkey(me)?.author;
  const list = said.get(at) ?? [];
  const id = `${'d'.repeat(56)}${String(Date.now() % 1e8).padStart(8, '0')}`;
  if (author)
    list.unshift({
      kind: 'live-chat',
      key: id,
      id,
      at: now,
      author,
      segments: [{ k: 'text', text }],
      own: true,
    });
  said.set(at, list.slice(0, 50));
  return id;
}

export function liveRows(w: World, q: Query): Row[] | undefined {
  if (q.source === 'live') return SPECS.map((s) => row(w, s));
  if (q.source !== 'stream') return;
  const s = SPECS.find((x) => address(x) === q.id);
  return s ? [row(w, s), ...chat(w, address(s))] : [];
}
