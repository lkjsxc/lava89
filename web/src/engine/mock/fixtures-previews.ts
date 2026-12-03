// Local test double only. No public requests or embed HTML.
import type { LinkPreview, Segment } from '../protocol.ts';
import { photo } from './art.ts';
import { externalPostFixtures } from './fixtures-external-posts.ts';
import { LONG_TITLE, LONG_WORD } from './fixtures-stress.ts';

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
      const kind = u.host === 'x.com' ? 'post' : u.host === 'unavailable.example' ? 'link' : 'page';
      return {
        source: url,
        url,
        siteName: u.host,
        kind,
        title: u.pathname.startsWith('/stress/')
          ? LONG_TITLE
          : kind === 'post'
            ? 'Aoi (@aoi)'
            : kind === 'link'
              ? u.pathname
              : u.pathname.includes('japanese')
                ? '街の図書館で過ごす静かな午後'
                : 'A quieter place to read the news',
        description: u.pathname.startsWith('/stress/')
          ? LONG_WORD
          : kind === 'post'
            ? 'A small note about making room for reading.'
            : 'Notes, places and the people who keep them open.',
        imageUrl: u.pathname.includes('picture') ? photo(480, 352, 160) : undefined,
        ...(url === externalPostFixtures.ready.url ? { post: externalPostFixtures.ready } : {}),
      };
    });
}
