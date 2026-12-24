import type { ExternalPost, ExternalPostContent } from '../protocol.ts';
import { photo } from './art.ts';

const base = { provider: 'x' as const, url: 'https://x.com/aoi/status/123' };
const content: ExternalPostContent = {
  url: base.url,
  author: { name: 'Aoi', handle: 'aoi', url: 'https://x.com/aoi', avatarUrl: photo(48, 48, 160) },
  text: [
    { kind: 'text', text: 'A small note about making room for reading. ' },
    { kind: 'hashtag', text: '#Reading', url: 'https://x.com/hashtag/Reading' },
  ],
  media: [
    { kind: 'image', url: photo(480, 352, 160), width: 480, height: 352, alt: 'Reading room' },
    { kind: 'video', url: photo(640, 360, 220), width: 640, height: 360 },
  ],
  createdAt: 1700000000,
};

export const externalPostFixtures = {
  loading: { ...base, state: 'loading' },
  ready: {
    ...base,
    state: 'ready',
    content,
    quote: {
      url: 'https://x.com/mika/status/122',
      author: { name: 'Mika', handle: 'mika', url: 'https://x.com/mika' },
      text: [{ kind: 'text', text: 'Where do you like to read?' }],
      media: [],
      createdAt: 1699999000,
    },
    replyToUrl: 'https://x.com/mika/status/121',
  },
  partial: {
    ...base,
    state: 'partial',
    content: {
      url: base.url,
      author: { name: 'Aoi' },
      // As X's public text source gives it: a t.co address, and the attached picture as an address.
      text: [
        ...content.text,
        { kind: 'text', text: ' https://t.co/0bVDbEsJYi pic.twitter.com/QPmXh4FZYZ' },
      ],
      media: [],
    },
  },
  unavailable: { ...base, state: 'unavailable' },
  restricted: { ...base, state: 'restricted' },
} as const satisfies Record<ExternalPost['state'], ExternalPost>;

/** One niconico and one Vimeo video and one Bluesky post, as the preview host answers them. */
export const siteFixtures: Record<string, ExternalPost> = {
  'https://www.nicovideo.jp/watch/sm9': video(
    'niconico',
    'https://www.nicovideo.jp/watch/sm9',
    '【作業用BGM】雨の日の図書館で流れていそうなピアノ',
    '窓辺の人',
    [1280, 720],
  ),
  'https://vimeo.com/76979871': video(
    'vimeo',
    'https://vimeo.com/76979871',
    'Clay, water, fire: a day at the kiln',
    'Slow Films',
    [480, 200],
  ),
  'https://bsky.app/profile/aoi.example/post/3kk': {
    provider: 'bluesky',
    url: 'https://bsky.app/profile/aoi.example/post/3kk',
    state: 'ready',
    content: {
      url: 'https://bsky.app/profile/aoi.example/post/3kk',
      author: {
        name: 'Aoi',
        handle: 'aoi.example',
        url: 'https://bsky.app/profile/aoi.example',
        avatarUrl: photo(48, 48, 160),
      },
      text: [
        { kind: 'text', text: 'The tide pools are full this morning. ' },
        { kind: 'hashtag', text: '#sea', url: 'https://bsky.app/hashtag/sea' },
      ],
      media: [{ kind: 'image', url: photo(640, 480, 190), width: 640, height: 480, alt: 'Sea' }],
      createdAt: 1700000000,
    },
  },
};

function video(
  provider: 'niconico' | 'vimeo',
  url: string,
  title: string,
  name: string,
  [w, h]: readonly [number, number],
): ExternalPost {
  return {
    provider,
    url,
    state: 'ready',
    content: {
      url,
      author: { name },
      text: [{ kind: 'text', text: title }],
      media: [{ kind: 'video', url: photo(w, h, 200), width: w, height: h, alt: title }],
    },
  };
}

/** A YouTube video as the preview host answers it (oEmbed): title, channel and a poster in the video's frame. */
export function youtubeFixture(
  url: string,
  short: boolean,
  state: ExternalPost['state'],
): ExternalPost {
  if (state !== 'ready') return { provider: 'youtube', url, state } as ExternalPost;
  const [w, h] = short ? [270, 480] : [480, 270];
  const title = short
    ? 'A minute by the river at dawn'
    : '川沿いの朝 — fog lifting over the water (4K walk, no talking)';
  return {
    provider: 'youtube',
    url,
    state,
    content: {
      url,
      author: { name: 'Komorebi Walks', url: 'https://www.youtube.com/@komorebi' },
      text: [{ kind: 'text', text: title }],
      media: [{ kind: 'video', url: photo(w, h, 200), width: w, height: h, alt: title }],
    },
  };
}
