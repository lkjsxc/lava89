// A fixed signed archive and a small thread on the same read-only loopback relay.
import { createHash } from 'node:crypto';
import { signFixtureEvent, profiles } from '../experience-bench/fixture.mjs';
import { startRelay } from '../experience-bench/relay.mjs';
import { serveBuild } from '../experience-bench/browser.mjs';
import { verifiedRecord } from '../../web/scripts/smoke-rail-history.mjs';

export const imageOrigin = 'https://media.scroll-fixture.invalid';

export async function startFixture(dist, stamp) {
  const event = (author, fields) => signFixtureEvent(Buffer.alloc(32, author + 1), fields);
  const profilesByAuthor = Array.from({ length: 32 }, (_, i) => event(i, {
    created_at: stamp - 90, kind: 0, tags: [],
    content: JSON.stringify({ name: 'Local reader ' + i, picture: imageOrigin + '/face-' + i + '.png?size=36' }),
  }));
  const root = event(0, { kind: 1, created_at: stamp - 200, tags: [], content: 'Local scrolling thread' });
  const notes = Array.from({ length: 2500 }, (_, i) => {
    let content = 'Archive row ' + i + '. ' + 'A timeline with mixed line lengths. '.repeat(1 + i % 8);
    const tags = [];
    if (i % 5 === 0) {
      const url = imageOrigin + '/image-' + (i % 29) + '.png';
      content += '\n' + url;
      tags.push(['imeta', 'url ' + url, 'm image/png', 'dim 512x512']);
    }
    if (i % 7 === 0) {
      content += ' :fixture:';
      tags.push(['emoji', 'fixture', imageOrigin + '/emoji.png']);
    }
    if (i % 9 === 0) tags.push(['q', root.id, '', root.pubkey]);
    if (i % 4 === 1 && i < 600) tags.push(['e', root.id, '', 'root'], ['p', root.pubkey]);
    return event(i % 32, { kind: 1, created_at: stamp - 240 - i * 1500, tags, content });
  });
  const account = profilesByAuthor[0].pubkey;
  const follows = event(0, { kind: 3, created_at: stamp, content: '',
    tags: profilesByAuthor.slice(1).map(e => ['p', e.pubkey]) });
  const initial = [follows, ...profilesByAuthor, root, ...notes];
  const relay = await startRelay({ initial }, profiles.healthy);
  try {
    const server = await serveBuild(dist, relay.url);
    return {
      base: server.base, relay, account, root: root.id, records: initial.map(verifiedRecord),
      digest: createHash('sha256').update(initial.map(e => e.id).join('\n')).digest('hex'),
      async close() { try { await server.close(); } finally { await relay.close(); } },
    };
  } catch (error) {
    await relay.close();
    throw error;
  }
}
