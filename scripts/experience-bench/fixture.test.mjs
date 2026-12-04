import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocket } from 'ws';
import { validEvent } from '../nostr/event.mjs';
import { cohort, compareRows, makeFixture } from './fixture.mjs';
import { startRelay } from './relay.mjs';
import { problems, table } from './report.mjs';
import { wakeEvidence } from './wake.mjs';

test('fixture signatures, matching partial coverage, and visual order have fixed truth', () => {
  const fixture = makeFixture(1796385500);
  assert.deepEqual(makeFixture(fixture.stamp), fixture);
  const events = [...fixture.fresh, ...fixture.initial];
  const expected = events.map(({ id }) => id);
  assert.equal(new Set(expected).size, events.length);
  assert(events.every(validEvent));
  assert.equal(new Set(events.map(({ pubkey }) => pubkey)).size, events.length);
  assert.deepEqual(events.map(({ created_at }) => created_at), events.map(({ created_at }) => created_at).toSorted((a, b) => b - a));
  const left = cohort(fixture.initial, 0, 2);
  const right = cohort(fixture.initial, 1, 2);
  assert.deepEqual(left.filter((event) => right.includes(event)), [fixture.initial[2]]);
  assert.equal(new Set([...left, ...right]).size, fixture.initial.length);
  const healthy = cohort(fixture.initial, 0, 1);
  healthy.unshift(...fixture.fresh);
  assert.equal(fixture.initial.length, 20);
  assert.deepEqual(compareRows(['a', 'b', 'c'], ['c', 'b', 'b', 'x']),
    { missing: ['a'], duplicates: ['b'], unexpected: ['x'], outOfOrder: ['b'] });
});

async function query(relay, route, filter) {
  const socket = new WebSocket(`${relay.url}/r/${route}`);
  try {
    const frames = [];
    const done = new Promise((resolve, reject) => {
      socket.on('message', (raw) => {
        const frame = JSON.parse(String(raw));
        if (frame[0] === 'EOSE') resolve(frames);
        else frames.push(frame);
      });
      socket.once('error', reject);
    });
    await once(socket, 'open');
    socket.send(JSON.stringify(['REQ', 'rows', filter]));
    return await done;
  } finally {
    socket.close();
  }
}

test('loopback relay delays its EOSE, honors filter limits and stores missed arrivals for replay',
  { timeout: 3000 }, async (t) => {
    const fixture = makeFixture(1796385500);
    const relay = await startRelay(fixture, { replayMs: [5, 10], eoseMs: [20, 40] });
    t.after(() => relay.close());
    const rows = (frames) => frames.map(([, , { id }]) => id);
    const later = await query(relay, 1, { kinds: [1], limit: 2 });
    assert.deepEqual(rows(later), [fixture.initial[2].id, fixture.initial[1].id]);
    const wire = relay.observer.trace;
    assert(wire.find((frame) => frame.t === 'EOSE').at - wire.find((frame) => frame.t === 'REQ').at >= 30);
    relay.mute(true);
    assert.deepEqual(await query(relay, 0, { kinds: [1] }), []);
    relay.outage(true);
    relay.arrivals(fixture.fresh);
    relay.outage(false);
    relay.mute(false);
    assert.deepEqual(rows(await query(relay, 0, { kinds: [1], since: fixture.stamp })),
      fixture.fresh.toReversed().map(({ id }) => id));
  });

test('blackholed socket stays open while a replacement replays the exact missed IDs',
  { timeout: 3000 }, async (t) => {
    const fixture = makeFixture(1796385500);
    const relay = await startRelay(fixture, { replayMs: [5], eoseMs: [20] });
    t.after(() => relay.close());
    const socket = new WebSocket(`${relay.url}/r/0`);
    await once(socket, 'open');
    const reply = once(socket, 'message');
    socket.send(JSON.stringify(['REQ', 'before', { kinds: [1], limit: 0 }]));
    assert.equal(JSON.parse(String((await reply)[0]))[0], 'EOSE');
    const [old] = relay.observer.snapshot().active;
    relay.observer.retireSockets();
    relay.arrivals(fixture.fresh);
    socket.send(JSON.stringify(['REQ', 'wake', { ids: ['0'.repeat(64)], limit: 0 }]));
    const replay = await query(relay, 0, { kinds: [1], since: fixture.stamp });
    assert.equal(socket.readyState, WebSocket.OPEN);
    assert(relay.observer.trace.some(({ t, id, wire, direction }) =>
      t === 'EOSE' && id === old && wire === 'wake' && direction === 'drop'));
    assert.deepEqual(replay.map(([, , { id }]) => id), fixture.fresh.toReversed().map(({ id }) => id));
  });

test('an interruption reserves both fresh events for replay on just the interrupted route',
  { timeout: 3000 }, async (t) => {
    const fixture = makeFixture(1796385500);
    const relay = await startRelay(fixture, { replayMs: [5, 5], eoseMs: [20, 20] });
    t.after(() => relay.close());
    const filter = { kinds: [1], since: fixture.stamp };
    relay.interrupt(1, true);
    relay.arrivals(fixture.fresh, 1);
    assert.deepEqual(await query(relay, 0, filter), []);
    relay.interrupt(1, false);
    relay.arrivals(fixture.fresh);
    assert.deepEqual(await query(relay, 0, filter), []);
    assert.deepEqual((await query(relay, 1, filter)).map(([, , event]) => event.id),
      fixture.fresh.toReversed().map(({ id }) => id));
  });

test('wake evidence uses trusted browser transitions and a replacement socket', () => {
  const trace = [
    { t: 'visibilitychange', at: 10, state: 'hidden', trusted: true },
    { t: 'visibilitychange', at: 19, state: 'visible', trusted: false },
    { t: 'visibilitychange', at: 21, state: 'visible', trusted: true },
  ];
  const wire = [
    { t: 'socket.close', at: 22, id: 1 },
    { t: 'socket.open', at: 23, id: 2 },
    { t: 'EVENT', at: 24, id: 2, direction: 'out', event: 'fresh' },
  ];
  const state = { hiddenAt: 11, returnRequestedAt: 20, socketsBeforeReturn: [1] };
  const evidence = wakeEvidence(trace, state, wire, ['fresh'], 30);
  assert.equal(evidence.hiddenMs, 11);
  assert.equal(evidence.fromNativeWakeMs, 9);
  assert.deepEqual(evidence.replayedIds, ['fresh']);
  assert.deepEqual(evidence.retiredOnReturn, [wire[0]]);
});

test('report retains incomplete runs and compares matched treatments', () => {
  const result = (label, ms) => ({
    label, browser: 'chromium', profile: 'healthy', error: 'stopped', pageErrors: [],
    cold: { first: { ms } },
  });
  const baseline = result('baseline', 53);
  const markdown = table({
    browsers: ['chromium'], profiles: ['healthy'], builds: [{ label: 'baseline' }, { label: 'candidate' }],
    results: [baseline, result('candidate', 51)],
  });
  assert.match(markdown, /Candidate - baseline \| chromium \| healthy \| \| -2 \| n\/a/);
  assert(problems(baseline).includes('reader incomplete'));
});
