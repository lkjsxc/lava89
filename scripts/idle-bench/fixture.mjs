// A lived-in account with overlapping second-degree follows. Keep the graph
// below the 12,000-person score bound while crossing the 50,000 parsed-key bound.
import { createHash } from 'node:crypto';
import { signFixtureEvent } from '../experience-bench/fixture.mjs';
import { verifiedRecord } from '../../web/scripts/smoke-rail-history.mjs';

export function fixture(stamp, width) {
  const sign = (author, kind, created_at, tags, content = '') =>
    signFixtureEvent(Buffer.alloc(32, author + 1), { kind, created_at, tags, content });
  const people = Array.from({ length: 97 }, (_, i) => sign(i, 0, stamp - 2, [],
    JSON.stringify({ name: 'Reader ' + i })));
  const targets = Array.from({ length: width + 96 }, (_, i) => ['p',
    createHash('sha256').update('public follow target ' + i).digest('hex')]);
  const graph = people.slice(1).map((_, i) => sign(i + 1, 3, stamp - 3, targets.slice(i, i + width)));
  const account = people[0].pubkey;
  const ownerList = sign(0, 3, stamp - 1, people.slice(1).map(p => ['p', p.pubkey]));
  const notes = Array.from({ length: 2504 }, (_, i) =>
    sign(1 + i % 96, 1, stamp - 10 - i * 60, i % 11 === 0 ? [['p', account]] : [], 'Archive note ' + i));
  const initial = [ownerList, ...graph, ...people, ...notes];
  return { initial, account, profileTarget: people[1].pubkey, records: initial.map(verifiedRecord),
    digest: createHash('sha256').update(initial.map(e => e.id).join('')).digest('hex'),
    arrival(i, padding = '') {
      return sign(1 + i % 96, 1, stamp + Math.floor(i / 3) + 1,
        i % 5 === 0 ? [['p', account]] : [], 'Live note ' + i + padding);
    } };
}
