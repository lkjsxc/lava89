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
    content: { url: base.url, author: { name: 'Aoi' }, text: content.text, media: [] },
  },
  unavailable: { ...base, state: 'unavailable' },
  restricted: { ...base, state: 'restricted' },
} as const satisfies Record<ExternalPost['state'], ExternalPost>;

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
