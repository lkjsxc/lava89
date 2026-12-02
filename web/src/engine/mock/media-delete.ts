import { inspectMediaDelete } from '../client-media-delete.ts';
import type { Action, Media, MediaDeleteResult } from '../protocol.ts';
import { photo } from './art.ts';
import type { Core } from './engine.ts';

const hash = (c: string): string => c.repeat(64);
export const MEDIA_DELETE_FIXTURES: readonly Media[] = [
  {
    type: 'image',
    url: `https://blossom.band/${hash('a')}.png`,
    sha256: hash('a'),
    thumb: photo(640, 480, 210),
    w: 640,
    h: 480,
  },
  {
    type: 'image',
    url: 'https://nostr.build/media/deletion.png',
    sha256: hash('b'),
    thumb: photo(640, 480, 210),
    w: 640,
    h: 480,
  },
  {
    type: 'image',
    url: 'https://external.example.invalid/photo.png',
    thumb: photo(640, 480, 120),
    w: 640,
    h: 480,
  },
  {
    type: 'image',
    url: `https://blossom.band/${hash('c')}.png`,
    sha256: hash('c'),
    thumb: photo(640, 480, 210),
    w: 640,
    h: 480,
  },
  {
    type: 'image',
    url: `https://blossom.band/${hash('d')}.png`,
    sha256: hash('d'),
    thumb: photo(640, 480, 210),
    w: 640,
    h: 480,
  },
];
export function createMockMediaDelete(core: Core) {
  // Only the two success fixtures can transition, so retention is bounded.
  const deleted = new Set<string>();
  return (req: string, action: Extract<Action, { a: 'media.delete' }>): void => {
    const { eligible, host, protocol, sha256 } = inspectMediaDelete(
      { type: 'image', url: action.url, sha256: action.sha256 },
      core.world.state.servers,
    );
    const account = core.who.list().find((a) => a.author.pubkey === core.me());
    const index = MEDIA_DELETE_FIXTURES.findIndex(
      (m) => m.url === action.url && m.sha256 === sha256,
    );
    let status: MediaDeleteResult['status'] = 'unsupported';
    let httpStatus: number | undefined;
    if (!account || action.as !== core.me()) status = 'signed-out';
    else if (account.signer === 'none') status = 'read-only';
    else if (account.locked) status = 'locked';
    else if (eligible) {
      if (index === 4 || index < 0) {
        status = 'unauthorized';
        httpStatus = 403;
      } else if (index === 3 || deleted.has(action.url)) {
        status = 'not-found';
        httpStatus = 404;
      } else {
        status = 'deleted';
        httpStatus = 204;
        deleted.add(action.url);
      }
    }
    const result: MediaDeleteResult = {
      ok: status === 'deleted',
      status,
      host,
      protocol,
      sha256,
      httpStatus,
    };
    core.post({ t: 'result', req, ok: result.ok, mediaDelete: result });
  };
}
