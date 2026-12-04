// NIP-23 review fixtures (docs/articles.md): two articles as the engine would parse them. No real events.
import type { Article, ArticleBlock, Segment } from '../protocol.ts';
import { photo } from './art.ts';
import { articleChars } from './article-preview.ts';
import type { NoteSpec } from './fixtures-notes.ts';
import type { MNote } from './world.ts';

const p = (...inline: Segment[]): ArticleBlock => ({ k: 'paragraph', inline });
const text = (value: string, extra: Partial<Extract<Segment, { k: 'text' }>> = {}): Segment => ({
  k: 'text',
  text: value,
  ...extra,
});

const ENGLISH: readonly ArticleBlock[] = [
  p(
    text('Most of my walks start before the city wakes. The light is low, the streets are '),
    text('quiet', { mark: 1 }),
    text(', and every corner looks like a photograph waiting to be taken.'),
  ),
  { k: 'heading', level: 2, inline: [text('What I carry')] },
  {
    k: 'list',
    ordered: false,
    items: [
      [
        p(
          text('One body and one lens. '),
          text('Choosing less', { mark: 2 }),
          text(' is the point.'),
        ),
      ],
      [p(text('A notebook for the places I want to come back to.'))],
      [
        p(
          text('Film for the slow days, '),
          text('raw files', { code: true }),
          text(' for the rest.'),
        ),
      ],
    ],
  },
  {
    k: 'quote',
    blocks: [p(text('You do not take a photograph, you make it.'))],
  },
  {
    k: 'media',
    media: { type: 'image', url: photo(1200, 800, 28), w: 1200, h: 800, alt: 'River at dawn' },
  },
  { k: 'heading', level: 2, inline: [text('Settings I start from')] },
  {
    k: 'table',
    align: ['left', 'right', 'right'],
    head: [[text('Light')], [text('Aperture')], [text('Shutter')]],
    rows: [
      [[text('Before sunrise')], [text('f/2.8')], [text('1/60')]],
      [[text('Golden hour')], [text('f/5.6')], [text('1/250')]],
    ],
  },
  {
    k: 'code',
    lang: 'sh',
    text: 'exiftool -DateTimeOriginal -FNumber -ExposureTime walk-0412.raw',
  },
  { k: 'rule' },
  p(
    text('More walks are in '),
    { k: 'hashtag', tag: 'photography' },
    text(', and the gear notes are on '),
    { k: 'link', url: 'https://example.com/gear', text: 'my site' },
    text('.'),
  ),
];

const JAPANESE_SOURCE = `## はじめに

静かなタイムラインで**長い文章**を読みたい。そう思って、記事を書く場所を作りました。

- 下書きはこの端末に残る
- 公開したあとも同じアドレスで直せる

> 書くことは、考えることの続きです。
`;
const JAPANESE: readonly ArticleBlock[] = [
  { k: 'heading', level: 2, inline: [text('はじめに')] },
  p(
    text('静かなタイムラインで'),
    text('長い文章', { mark: 2 }),
    text('を読みたい。そう思って、記事を書く場所を作りました。'),
  ),
  {
    k: 'list',
    ordered: false,
    checks: [true, false],
    items: [[p(text('下書きはこの端末に残る'))], [p(text('公開したあとも同じアドレスで直せる'))]],
  },
  { k: 'quote', blocks: [p(text('書くことは、考えることの続きです。'))] },
];

export function addArticleFixtures(
  own: MNote,
  base: number,
  minute: number,
  idOf: (n: number) => string,
  make: (spec: NoteSpec, id: string, at: number) => MNote,
  add: (note: MNote) => MNote,
): void {
  const mine: Article = {
    identifier: 'nagai-bunshou',
    address: `naddr1${own.id.slice(0, 58)}`,
    title: '長い文章を書く場所',
    summary: 'lava89で記事を書いて、あとから直せるようにしました。',
    publishedAt: base - 3 * 24 * 60 * minute,
    topics: ['lava89', 'nostr'],
    chars: articleChars(JAPANESE),
    blocks: JAPANESE,
    source: JAPANESE_SOURCE,
  };
  add({ ...own, eventKind: 30023, segments: [], article: mine });
  const walk = make({ by: 'aoi', ago: 0, text: '' }, idOf(9710), base - 22 * minute);
  add({
    ...walk,
    eventKind: 30023,
    segments: [],
    article: {
      identifier: 'morning-walks',
      address: `naddr1${walk.id.slice(0, 58)}`,
      title: 'Morning walks with one lens',
      summary:
        'Why I leave most of my gear at home, what I look for before sunrise, and the settings I start from.',
      image: photo(1600, 800, 205),
      publishedAt: base - 22 * minute,
      topics: ['photography', 'walking', 'film', 'mornings'],
      chars: articleChars(ENGLISH),
      blocks: ENGLISH,
    },
  });
  for (const [index, author, title] of [
    [9711, 'kenji', 'A small workshop'],
    [9712, 'mio', 'Notes from the coast'],
    [9713, 'priya', 'A garden journal'],
  ] as const) {
    const note = make(
      { by: author, ago: 0, text: title },
      idOf(index),
      base - (index - 9200) * minute,
    );
    add({
      ...note,
      eventKind: 30023,
      segments: [],
      article: {
        identifier: 'journal',
        address: `naddr1${note.id.slice(0, 58)}`,
        title,
        publishedAt: note.at,
        topics: [],
        chars: title.length,
        blocks: [p(text(title))],
      },
    });
  }
  // Older articles of the same writers, enough to fill more than one page of the followed list.
  const writers = ['aoi', 'kenji', 'mio', 'priya'] as const;
  for (let n = 0; n < 140; n++) {
    const title = `Older article ${n + 1}`;
    const note = make(
      { by: writers[n % writers.length]!, ago: 0, text: title },
      idOf(8100 + n),
      base - (2 * 24 * 60 + n * 90) * minute,
    );
    add({
      ...note,
      eventKind: 30023,
      segments: [],
      article: {
        identifier: `older-${n}`,
        address: `naddr1${note.id.slice(0, 58)}`,
        title,
        publishedAt: note.at,
        topics: [],
        chars: title.length,
        blocks: [p(text(title))],
      },
    });
  }
}

export function articleSearch(n: MNote, text: string): string {
  const a = n.article;
  if (!a) return text;
  return [text, a.title, a.summary ?? '', ...a.topics, n.by.author.name, n.by.author.npub]
    .join(' ')
    .toLowerCase();
}
