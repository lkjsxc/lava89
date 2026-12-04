import { schnorr } from '@noble/curves/secp256k1.js';
import { eventDigest } from '../nostr/event.mjs';

export const profiles = {
  healthy: { replayMs: [20], eoseMs: [20], outageMs: 0 },
  partial: { replayMs: [20, 650], eoseMs: [40, 1100], outageMs: 0 },
  reconnect: { replayMs: [20], eoseMs: [20], outageMs: 750 },
  'stale-wake': { replayMs: [20], eoseMs: [20], hiddenMs: 2000, stale: true },
  'two-tabs': { replayMs: [20], eoseMs: [20], hiddenMs: 2000, peer: true },
};

export const defaultProfiles = ['healthy', 'partial', 'reconnect'];

export function signFixtureEvent(key, fields) {
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const event = { ...fields, pubkey };
  const digest = eventDigest(event);
  const sig = Buffer.from(schnorr.sign(digest, key, Buffer.alloc(32))).toString('hex');
  return { ...event, id: digest.toString('hex'), sig };
}

export function makeFixture(stamp) {
  function sign(name, i, created_at) {
    return signFixtureEvent(Buffer.alloc(32, i + 1), {
      kind: 1, created_at, tags: [], content: `Benchmark ${name} ${i}`,
    });
  }
  const initial = Array.from({ length: 20 }, (_, i) => sign('seed', i, stamp - 10 - i * 3));
  const fresh = [sign('arrival', 20, stamp + 1), sign('arrival', 21, stamp)];
  return { stamp, initial, fresh };
}

export function cohort(initial, route, routes) {
  return routes === 1 ? [...initial] : initial.filter((_, i) => i % routes === route || i === 2);
}

export function compareRows(expected, actual) {
  const ranks = new Map(expected.map((id, index) => [id, index]));
  const seen = new Set(), duplicates = new Set(), unexpected = new Set(), outOfOrder = [];
  let high = -1;
  for (const id of actual) {
    if (seen.has(id)) {
      duplicates.add(id);
      continue;
    }
    seen.add(id);
    const rank = ranks.get(id);
    if (rank === undefined) unexpected.add(id);
    else if (rank < high) outOfOrder.push(id);
    else high = rank;
  }
  return {
    missing: expected.filter((id) => !seen.has(id)),
    duplicates: [...duplicates], unexpected: [...unexpected], outOfOrder,
  };
}
