import assert from 'node:assert/strict';
import test from 'node:test';
import { latest } from './account.mjs';
import { frame, loopback } from './test-fixture.mjs';
import { Network, T, URLS, author, friend, lkjsxc, other, setup, sign } from './account-fixture.mjs';

// A read function under which `url` streams what it holds and then forgets it: after its first kind read it
// serves only `events` and answers completely.
function forgetful(network, url, events) {
  let first = true;
  return async (relay, filter, onEvent) => {
    const outcome = await network.read(relay, filter, onEvent);
    if (relay === url && !filter.ids && first) {
      first = false;
      network.relay(url).events = events;
      network.set([url], { mode: 'ok' });
    }
    return outcome;
  };
}

const down = url => ({ relay: url, status: 'connection-error', count: 0 });
const revision = db => db.prepare('SELECT id FROM account_revisions WHERE kind = 3').get()?.id;

test('a newer list the first read saw and the second read lost still refuses the edit', async t => {
  const network = new Network();
  const { run, rows, keyLoads, db } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  const newest = sign({ kind: 3, tags: [['p', friend], ['p', other]], content: '' }, T - 50000);
  network.seed(base, URLS.slice(0, 4));
  network.seed(newest, [URLS[4]]);
  network.set([URLS[4]], { mode: 'timeout' });
  // The second read and the send boundary would see five complete answers agreeing on the older list.
  const read = forgetful(network, URLS[4], [base]);
  await assert.rejects(run(['follow', lkjsxc], { read }), new RegExp(`older revision than ${newest.id}`));
  assert.equal(revision(db), newest.id);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
  assert.equal(network.sent.length, 0);
});

test('a list the first read saw and the second read lost refuses a first contact list', async t => {
  const network = new Network();
  const { run, rows, keyLoads, db } = setup(t, network);
  const seen = sign({ kind: 3, tags: [['p', other]], content: '' }, T - 50000);
  network.seed(seen, [URLS[4]]);
  network.set([URLS[4]], { mode: 'timeout' });
  // Afterwards every relay answers completely with nothing, which alone would allow --new-list.
  const read = forgetful(network, URLS[4], []);
  await assert.rejects(run(['follow', lkjsxc, '--new-list'], { read }), new RegExp(`older revision than ${seen.id}`));
  assert.equal(revision(db), seen.id);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
});

test('an EVENT past the read limit still counts as evidence before the answer is called saturated', async t => {
  const events = [1, 2, 3, 4, 5].map(index => sign({ kind: 3, tags: [], content: `${index}` }, T - 100 + index));
  const hidden = sign({ kind: 3, tags: [['p', other]], content: '' }, T);
  const url = await loopback(t, (socket, [, target]) => {
    for (const event of [...events, hidden]) frame(socket, 'EVENT', target, event);
    frame(socket, 'EOSE', target);
  });
  const found = await latest(3, { relays: [url], author });
  assert.equal(found.relays[0].status, 'saturated');
  assert.equal(found.event.id, hidden.id);
});

test('a kind read with the exact bytes records delivery and convergence when every ID query fails', async t => {
  const network = new Network();
  const { run, rows } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  const read = (url, filter, onEvent) => (filter.ids ? down(url) : network.read(url, filter, onEvent));
  const result = await run(['follow', lkjsxc], { read });
  assert.equal(result.status, 'converged');
  assert.equal(result.delivered_at, T);
  assert.deepEqual(result.latest.exact, URLS);
  const [row] = rows();
  assert.deepEqual([row.delivered_at, row.converged_at, row.resolution], [T, T, 'converged']);
  const [receipt] = rows('account_attempts');
  assert.ok(receipt.sent_at);
  assert.deepEqual(JSON.parse(receipt.latest).exact, URLS);
  assert.ok(JSON.parse(receipt.readbacks).every(outcome => !outcome.exact));
});

test('recovery that finds its own edit settled by a kind read keeps that read as a receipt and delivery', async t => {
  const network = new Network();
  const { run, rows, time } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  let sent = false;
  const send = (url, event) => {
    sent = true;
    return network.send(url, event);
  };
  // Every read after the send fails, so the first command cannot tell that it was delivered.
  const blind = (url, filter, onEvent) => (filter.ids || sent ? down(url) : network.read(url, filter, onEvent));
  const first = await run(['follow', lkjsxc], { read: blind, send });
  assert.equal(first.status, 'unconfirmed');
  assert.equal(rows()[0].delivered_at, null);
  time.now += 60;
  const next = await run(['follow', other]);
  assert.deepEqual([next.status, next.base], ['converged', first.id]);
  const own = rows().find(row => row.id === first.id);
  assert.deepEqual([own.delivered_at, own.converged_at, own.resolution], [T + 60, T + 60, 'converged']);
  const receipts = rows('account_attempts').filter(row => row.event === first.id);
  assert.deepEqual(receipts.map(row => row.status), ['unconfirmed', 'converged']);
  assert.deepEqual(JSON.parse(receipts[1].latest).exact, URLS);
});

// The command that sends `event`'s edit sees no read after its send, so it ends unconfirmed without delivered_at.
async function blindSend(run, network) {
  let sent = false;
  const send = (url, event) => {
    sent = true;
    return network.send(url, event);
  };
  const blind = (url, filter, onEvent) => (filter.ids || sent ? down(url) : network.read(url, filter, onEvent));
  const first = await run(['follow', lkjsxc], { read: blind, send });
  assert.equal(first.status, 'unconfirmed');
  return first;
}

const receipts = (rows, id) => rows('account_receipts').filter(row => row.event === id)
  .map(row => [row.phase, JSON.parse(row.exact)]);

test('a single-relay exact echo seen once during recovery is kept as delivery when that relay forgets it', async t => {
  const network = new Network();
  const { run, rows, time } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  network.seed(base);
  const first = await blindSend(run, network);
  const sent = rows()[0];
  assert.equal(sent.delivered_at, null);
  // Only one relay still holds the edit; it forgets it after the first kind read, and no relay takes it again.
  for (const url of URLS) network.relay(url).events = [base];
  network.relay(URLS[0]).events.push(JSON.parse(sent.event));
  network.set(URLS, { accept: false });
  time.now += 60;
  const result = await run(['follow', other], { read: forgetful(network, URLS[0], [base]) });
  assert.equal(result.id, first.id);
  assert.equal(result.status, 'insufficient-quorum');
  assert.equal(rows().find(row => row.id === first.id).delivered_at, T + 60);
  assert.deepEqual(receipts(rows, first.id), [['recovery', [URLS[0]]]]);
});

test('an exact echo only the send-boundary read showed keeps its receipt when the final read sees no list', async t => {
  const network = new Network();
  const { run, rows, time } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  network.seed(base);
  const first = await blindSend(run, network);
  const event = JSON.parse(rows()[0].event);
  for (const url of URLS) network.relay(url).events = [base];
  network.set(URLS, { accept: false });
  // Kind reads: recovery shows the older list, the send boundary one exact copy, the final read nothing anywhere.
  const reads = new Map();
  const read = (url, filter, onEvent) => {
    if (filter.ids) return down(url);
    const count = (reads.get(url) ?? 0) + 1;
    reads.set(url, count);
    if (count === 2 && url === URLS[0]) network.relay(url).events = [event];
    if (count === 3) network.relay(url).events = [];
    return network.read(url, filter, onEvent);
  };
  time.now += 60;
  const result = await run(['follow', other], { read });
  assert.deepEqual([result.id, result.status, result.latest.exact], [first.id, 'insufficient-quorum', []]);
  assert.equal(rows().find(row => row.id === first.id).delivered_at, T + 60);
  assert.deepEqual(receipts(rows, first.id), [['send-boundary', [URLS[0]]]]);
  const [attempt] = rows('account_attempts').filter(row => row.event === first.id).slice(-1);
  assert.equal(rows('account_receipts')[0].attempt, attempt.id);
  assert.equal(JSON.parse(attempt.latest).id, null);
});
