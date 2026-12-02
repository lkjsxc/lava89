// An article that names posts the way the engine resolves them (ReferenceSegment.quote): a post alone on its line,
// one in a sentence, an article address, a loading one, an unavailable one and five in a row. No real events.
import type { ArticleBlock, Quote, ReferenceSegment, Segment } from '../protocol.ts';
import { photo } from './art.ts';
import { articleChars } from './article-preview.ts';
import type { NoteSpec } from './fixtures-notes.ts';
import { byHandle } from './people.ts';
import type { MNote } from './world.ts';
import { segment } from './world.ts';

const text = (value: string): Segment => ({ k: 'text', text: value });
const p = (...inline: Segment[]): ArticleBlock => ({ k: 'paragraph', inline });

const TARGETS: readonly (readonly [
  handle: string,
  ago: number,
  body: string,
  picture?: boolean,
])[] = [
  [
    'kenji',
    40,
    'Relay retention notes, second draft: what I keep, what I drop, and why the disk filled at 03:00 again.',
  ],
  ['sakura', 130, 'おはようございます。今朝は冷えますね。庭の霜がきれいでした。', true],
  ['mio', 300, 'Last light on the ridge. Slow shutter, a borrowed tripod.'],
  ['yuki', 420, 'NIP-28 の kind 42 が発言、と覚えました。'],
  ['aoi', 560, 'A short one.'],
  ['taro', 700, 'Build got faster. Maybe it is only me.'],
  ['ichiro', 900, 'Signal: one bar. Posted from the mountain.'],
];

function post(i: number): ReferenceSegment {
  const [handle, ago, body, picture] = TARGETS[i] ?? TARGETS[0] ?? ['aoi', 1, ''];
  const id = `refpost${String(i).padStart(2, '0')}`.padEnd(64, '0');
  const quote: Quote = {
    state: 'ok',
    id,
    author: byHandle(handle).author,
    at: Date.now() - ago * 60_000,
    segments: segment(body),
    media: picture ? [{ type: 'image', url: photo(900, 600, 340), w: 900, h: 600 }] : [],
  };
  const name = byHandle(handle).author.name;
  return {
    k: 'ref',
    bech32: `nevent1${id.slice(0, 58)}`,
    text: `Note · ${name}`,
    fallback: { kind: 'note', author: name },
    quote,
  };
}

const gone = (state: 'missing' | 'loading', tail: string): ReferenceSegment => {
  const id = `ref${tail}`.padEnd(64, '0');
  return {
    k: 'ref',
    bech32: `note1${id.slice(0, 58)}`,
    text: 'Note · Kenji',
    fallback: { kind: 'note', author: 'Kenji' },
    quote: { state, id },
  };
};

export function addReferenceFixtures(
  base: number,
  minute: number,
  idOf: (n: number) => string,
  make: (spec: NoteSpec, id: string, at: number) => MNote,
  add: (note: MNote) => MNote,
): void {
  const walk = make({ by: 'aoi', ago: 0, text: '' }, idOf(9711), base - 14 * 24 * 60 * minute);
  const address = `naddr1${idOf(9710).slice(0, 58)}`;
  const article: ReferenceSegment = {
    k: 'ref',
    bech32: address,
    text: 'Morning walks with one lens',
    quote: {
      state: 'ok',
      id: idOf(9710),
      author: byHandle('aoi').author,
      at: base - 22 * minute,
      segments: [],
      media: [],
      address: {
        bech32: address,
        kind: 'article',
        title: 'Morning walks with one lens',
        summary: 'Why I leave most of my gear at home.',
        image: photo(1600, 800, 205),
      },
    },
  };
  const blocks: readonly ArticleBlock[] = [
    p(text('Posts I keep coming back to.')),
    p(post(0)),
    p(
      text('I wrote this on the way home after reading '),
      post(1),
      text(', which says it better.'),
    ),
    p(article),
    p(gone('missing', 'gone')),
    p(gone('loading', 'wait')),
    p(
      text('Five in a row:\n'),
      post(2),
      text('\n'),
      post(3),
      text('\n'),
      post(4),
      text('\n'),
      post(5),
      text('\n'),
      post(6),
    ),
    p(text('That is all.')),
  ];
  add({
    ...walk,
    eventKind: 30023,
    segments: [],
    article: {
      identifier: 'posts-i-keep',
      address: `naddr1${walk.id.slice(0, 58)}`,
      title: 'Posts I keep coming back to',
      summary: 'Named posts, shown as posts.',
      publishedAt: base - 14 * 24 * 60 * minute,
      topics: ['nostr'],
      chars: articleChars(blocks),
      blocks,
    },
  });
}
