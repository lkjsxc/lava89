// Local test double only. No public requests or embed HTML.
import type { ExternalPost, LinkPreview, Segment } from '../protocol.ts';
import { photo } from './art.ts';
import { externalPostFixtures, youtubeFixture } from './fixtures-external-posts.ts';
import { LONG_TITLE, LONG_WORD } from './fixtures-stress.ts';

/** x.com and twitter.com status ids 123..127 are the five card states, in the order of the protocol. */
const STATES = ['ready', 'partial', 'loading', 'unavailable', 'restricted'] as const;
function externalPostFor(u: URL): ExternalPost | undefined {
  if (u.host !== 'x.com' && u.host !== 'twitter.com') return undefined;
  const id = Number(/^\/[^/]+\/status\/(\d+)$/.exec(u.pathname)?.[1]);
  const state = STATES[id - 123];
  return state ? { ...externalPostFixtures[state], url: u.href } : undefined;
}

/** The mock's reading of a video link (the engine's is lava89-protocol's youtube.rs): id xxxxxxxxxxx is gone and
 * loading0000 never settles. */
function youtubeFor(u: URL): ExternalPost | undefined {
  const host = u.host.replace(/^(www|m|music)\./, '');
  const [first, second] = u.pathname.split('/').filter(Boolean);
  const id =
    host === 'youtu.be'
      ? first
      : host === 'youtube.com' && first === 'watch'
        ? u.searchParams.get('v')
        : host === 'youtube.com' && ['shorts', 'live', 'embed'].includes(first ?? '')
          ? second
          : undefined;
  if (!id || !/^[\w-]{11}$/.test(id)) return undefined;
  const short = first === 'shorts';
  const t = Number(u.searchParams.get('t')?.replace(/s$/, '')) || 0;
  const canonical = short
    ? `https://www.youtube.com/shorts/${id}`
    : `https://www.youtube.com/watch?v=${id}${t ? `&t=${t}s` : ''}`;
  const state = id === 'xxxxxxxxxxx' ? 'unavailable' : id === 'loading0000' ? 'loading' : 'ready';
  return youtubeFixture(canonical, short, state);
}

const RIVER = 'https://walks.example/river';
export function previewFixtures(segments: readonly Segment[]): LinkPreview[] {
  return segments
    .filter((s): s is Extract<Segment, { k: 'link' }> => s.k === 'link')
    .slice(0, 2)
    .map(({ url }) => {
      if (url === RIVER)
        return {
          source: url,
          url,
          kind: 'page',
          title: '川沿いの散歩道',
          description: '橋から水辺の遊歩道を歩くコース。',
        };
      const u = new URL(url);
      const post = externalPostFor(u) ?? youtubeFor(u);
      if (post)
        return {
          source: url,
          url,
          siteName: post.provider === 'youtube' ? 'YouTube' : 'X',
          kind: post.state === 'loading' ? 'loading' : 'post',
          post,
        };
      const kind = u.host === 'unavailable.example' ? 'link' : 'page';
      return {
        source: url,
        url,
        siteName: u.host,
        kind,
        title: u.pathname.startsWith('/stress/')
          ? LONG_TITLE
          : kind === 'link'
            ? u.pathname
            : u.pathname.includes('japanese')
              ? '街の図書館で過ごす静かな午後'
              : 'A quieter place to read the news',
        description: u.pathname.startsWith('/stress/')
          ? LONG_WORD
          : 'Notes, places and the people who keep them open.',
        imageUrl: u.pathname.includes('picture') ? photo(480, 352, 160) : undefined,
      };
    });
}
