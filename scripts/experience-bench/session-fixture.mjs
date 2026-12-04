import { sameEvent, validEvent } from '../nostr/event.mjs';
import { makeFixture, signFixtureEvent } from './fixture.mjs';

// Global opens two simultaneous read routes on the pinned releases.
export const mixedRelay = { replayMs: [20, 650], eoseMs: [40, 1100] };
const arrivals = new Set(['read-history', 'interrupt-relay', 'two-tabs', 'return-to-tab']);

export function browsingFixture(plan, stamp) {
  const pulses = [];
  for (let atMs = 1000; atMs < plan.durationMs; atMs += 1000) {
    const sustained = atMs % 300000 >= 170000 && atMs % 300000 < 180000;
    if ((sustained || atMs % 5000 === 0) && !plan.steps.some((step) => Math.abs(step.atMs - atMs) < 2500))
      pulses.push({ atMs, action: 'relay-arrivals', sustained });
  }
  const steps = [...plan.steps.map((step) => ({ ...step })), ...pulses].sort((a, b) => a.atMs - b.atMs);
  // Keep the signed order and IDs fixed across arms without shifting browser time.
  const initialStamp = stamp - Math.floor(plan.durationMs / 1000) - 3;
  const { initial } = makeFixture(initialStamp);
  let created_at = initialStamp;
  for (const step of steps) {
    if (!arrivals.has(step.action) && step.action !== 'relay-arrivals') continue;
    created_at += 2;
    step.events = [0, 1].map((index) => signFixtureEvent(Buffer.alloc(32, 23 + index), {
      kind: 1, created_at: created_at - index, tags: [],
      content: `Browsing fixture ${plan.seed} ${step.atMs} ${index}`,
    }));
  }
  return { initial, stamp, steps };
}

export function fixtureAccount(content) {
  const key = Buffer.alloc(32, 25);
  const pubkey = signFixtureEvent(key, { kind: 1, content, created_at: 0, tags: [] }).pubkey;
  const signed = new Map();
  return {
    pubkey, signed,
    sign(event) {
      if (event.kind !== 1 || event.content !== content || event.pubkey !== pubkey)
        throw Error('Fixture signer only signs its declared session note');
      const result = signFixtureEvent(key, event);
      signed.set(result.id, result);
      return result;
    },
    accept(event) {
      return sameEvent(event, signed.get(event.id)) && validEvent(event);
    },
  };
}
