import assert from 'node:assert/strict';
import test from 'node:test';
import { account, initAccount, latest } from './account.mjs';
import { constrainedSigner } from './signer.mjs';
import { frame, loopback, stateFixture } from './test-fixture.mjs';
import { Network, T, URLS, author, friend, lkjsxc, other, secret, setup, sign } from './account-fixture.mjs';

test('a profile edit changes one field over the quorum-agreed newest revision and converges', async t => {
  const network = new Network();
  const { run, stored, rows, keyLoads } = setup(t, network);
  const metadata = { name: 'lava89', about: 'A client', picture: 'https://example.invalid/p.png', banner: 'b',
    website: 'https://example.invalid', nip05: 'old@example.invalid', custom: { nested: true } };
  const older = sign({ kind: 0, tags: [], content: '{"name":"old"}' }, T - 200000);
  const base = sign({ kind: 0, tags: [['alt', 'profile']], content: JSON.stringify(metadata) }, T - 100000);
  network.seed(older, URLS.slice(0, 2));
  network.seed(base);
  const result = await run(['profile', 'nip05', 'lava89@example.invalid']);
  assert.equal(result.status, 'converged');
  assert.equal(result.base, base.id);
  assert.equal(result.latest.id, result.id);
  assert.equal(result.latest.agree, 5);
  const event = stored(result.id);
  assert.deepEqual(event.tags, base.tags);
  assert.equal(event.content, JSON.stringify({ ...metadata, nip05: 'lava89@example.invalid' }));
  assert.deepEqual(Object.keys(JSON.parse(event.content)), Object.keys(metadata));
  const [row] = rows();
  assert.equal(row.resolution, 'converged');
  assert.ok(row.delivered_at && row.converged_at);
  const again = await run(['profile', 'nip05', 'lava89@example.invalid']);
  assert.deepEqual([again.status, again.base], ['unchanged', result.id]);
  assert.equal(keyLoads.count, 1);
});

test('a follow appends one p tag after every existing tag and never duplicates it', async t => {
  const network = new Network();
  const { run, stored, keyLoads } = setup(t, network);
  const tags = [['p', friend, 'wss://relay.example.invalid/', 'pet'], ['t', 'nostr']];
  const base = sign({ kind: 3, tags, content: '{"wss://relay.example.invalid/":{"read":true}}' }, T - 100000);
  network.seed(base);
  const result = await run(['follow', lkjsxc]);
  assert.equal(result.status, 'converged');
  const event = stored(result.id);
  assert.deepEqual(event.tags, [...tags, ['p', lkjsxc]]);
  assert.equal(event.content, base.content);
  assert.equal(event.created_at, T);
  assert.equal((await run(['follow', lkjsxc])).status, 'unchanged');
  assert.equal(keyLoads.count, 1);
});

test('a new contact list needs --new-list and a complete empty answer from every configured relay', async t => {
  const network = new Network();
  const { run, stored, keyLoads } = setup(t, network);
  await assert.rejects(run(['follow', lkjsxc]), /--new-list/);
  network.set([URLS[4]], { mode: 'down' });
  await assert.rejects(run(['follow', lkjsxc, '--new-list']), /every configured relay/);
  network.set([URLS[4]], { mode: 'ok' });
  assert.equal(keyLoads.count, 0);
  const result = await run(['follow', lkjsxc, '--new-list']);
  assert.equal(result.status, 'converged');
  assert.equal(result.base, null);
  assert.deepEqual(stored(result.id).tags, [['p', lkjsxc]]);
  await assert.rejects(run(['follow', friend, '--new-list']), /contact list exists/);
});

test('a new contact list postponed at the send boundary is retried with the same signed event', async t => {
  const network = new Network();
  const { run, rows, keyLoads } = setup(t, network);
  let lists = 0;
  // The boundary reread (the second kind-3 read after signing) loses one relay.
  const read = (url, filter, onEvent) => {
    if (!filter.ids && url === URLS[0] && ++lists === 3) return { relay: url, status: 'timeout', count: 0 };
    return network.read(url, filter, onEvent);
  };
  await assert.rejects(run(['follow', lkjsxc, '--new-list'], { read }), /no longer agree/);
  assert.equal(network.sent.length, 0);
  const result = await run(['follow', lkjsxc, '--new-list']);
  assert.equal(result.status, 'converged');
  assert.equal(result.id, rows()[0].id);
  assert.equal(keyLoads.count, 1);
});

test('disagreeing or partial relay answers never let an older revision be edited', async t => {
  const network = new Network();
  const { run, rows, keyLoads, options } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  const newest = sign({ kind: 3, tags: [['p', friend], ['p', other]], content: '' }, T - 50000);
  network.seed(base, URLS.slice(0, 3));
  network.seed(newest, URLS.slice(3));
  // Three complete answers agree on the older list, but two relays show a newer one.
  await assert.rejects(run(['follow', lkjsxc]), /Only 2 relays answered completely with the newest revision/);
  // A newer revision streamed by a relay that then timed out is still evidence.
  network.relay(URLS[3]).events = [base];
  network.relay(URLS[4]).events = [newest];
  network.set([URLS[4]], { mode: 'timeout' });
  const found = await latest(3, options());
  assert.equal(found.event.id, newest.id);
  assert.deepEqual([found.complete, found.agree], [4, 0]);
  await assert.rejects(run(['follow', lkjsxc]), /Only 0 relays/);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
});

test('a high-water revision seen earlier refuses later stale answers even with a quorum', async t => {
  const network = new Network();
  const { run, keyLoads } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  const newest = sign({ kind: 3, tags: [['p', other]], content: '' }, T - 50000);
  network.seed(base, URLS.slice(0, 3));
  network.seed(newest, URLS.slice(3));
  await assert.rejects(run(['follow', lkjsxc]), /Only 2 relays/);
  // The two relays that served the newer list are gone; the stale three still form a "quorum".
  network.set(URLS.slice(3), { mode: 'down' });
  await assert.rejects(run(['follow', lkjsxc]), new RegExp(`older revision than ${newest.id}`));
  assert.equal(keyLoads.count, 0);
});

test('an own edit that relays lost is redelivered byte for byte before a new edit, never edited over', async t => {
  const network = new Network();
  const { run, rows, keyLoads, time } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  network.seed(base);
  const first = await run(['follow', lkjsxc]);
  assert.equal(first.status, 'converged');
  // Every relay rolls back to the old list and refuses writes for now.
  for (const url of URLS) network.relay(url).events = [base];
  network.set(URLS, { accept: false });
  time.now += 60;
  const blocked = await run(['follow', other]);
  assert.equal(blocked.id, first.id);
  // Its earlier exact echo stays a delivery fact, so this is a missing quorum rather than an unconfirmed send.
  assert.equal(blocked.status, 'insufficient-quorum');
  assert.match(blocked.recovering, /must settle/);
  assert.equal(keyLoads.count, 1);
  network.set(URLS, { accept: true });
  time.now += 60;
  const next = await run(['follow', other]);
  assert.equal(next.status, 'converged');
  assert.equal(next.base, first.id);
  assert.deepEqual(JSON.parse(rows().at(-1).event).tags, [['p', friend], ['p', lkjsxc], ['p', other]]);
  assert.equal(keyLoads.count, 2);
});

test('partial replication reports insufficient quorum, and a rerun resends the same event only where missing', async t => {
  const network = new Network();
  const { run, rows, keyLoads } = setup(t, network);
  const base = sign({ kind: 0, tags: [], content: '{"name":"lava89"}' }, T - 100000);
  network.seed(base);
  network.set(URLS.slice(2), { accept: false });
  const first = await run(['profile', 'nip05', 'lava89@example.invalid']);
  assert.equal(first.status, 'insufficient-quorum');
  assert.equal(first.latest.agree, 2);
  assert.equal(first.holding, 2);
  network.set(URLS, { accept: true });
  network.sent.length = 0;
  const second = await run(['profile', 'nip05', 'lava89@example.invalid']);
  assert.deepEqual([second.status, second.base], ['unchanged', first.id]);
  assert.deepEqual(network.sent.map(sent => sent.url), URLS.slice(2));
  assert.ok(network.sent.every(sent => sent.id === first.id));
  assert.equal(keyLoads.count, 1);
  const attempts = rows('account_attempts');
  assert.deepEqual(attempts.map(row => row.status), ['insufficient-quorum', 'converged']);
  assert.equal(rows()[0].resolution, 'converged');
});

test('profile A, then B, then A again signs a new edit over B instead of reusing the first one', async t => {
  const network = new Network();
  const { run, stored, keyLoads, time } = setup(t, network);
  network.seed(sign({ kind: 0, tags: [], content: '{"name":"lava89"}' }, T - 100000));
  const a = await run(['profile', 'nip05', 'a@example.invalid']);
  time.now += 10;
  const b = await run(['profile', 'nip05', 'b@example.invalid']);
  time.now += 10;
  const again = await run(['profile', 'nip05', 'a@example.invalid']);
  assert.deepEqual([a.status, b.status, again.status], ['converged', 'converged', 'converged']);
  assert.notEqual(again.id, a.id);
  assert.equal(again.base, b.id);
  assert.equal(JSON.parse(stored(again.id).content).nip05, 'a@example.invalid');
  assert.equal(keyLoads.count, 3);
});

test('a newer revision that appears after signing voids the edit before any relay sees it', async t => {
  const network = new Network();
  const { run, rows, signer, options, db } = setup(t, network);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000);
  network.seed(base);
  let raced = false;
  const racing = { ...signer, follow(input) {
    const event = signer.follow(input);
    if (!raced) {
      raced = true;
      for (const url of URLS) network.relay(url).events = [sign({ kind: 3, tags: [['p', friend], ['p', other]], content: '' }, T - 50000)];
    }
    return event;
  } };
  await assert.rejects(account(db, ['follow', lkjsxc], racing, options()), /newer revision appeared/);
  assert.equal(network.sent.length, 0);
  assert.deepEqual(rows().map(row => row.resolution), ['voided']);
  const retried = await run(['follow', lkjsxc]);
  assert.equal(retried.status, 'converged');
  assert.deepEqual(JSON.parse(rows().at(-1).event).tags, [['p', friend], ['p', other], ['p', lkjsxc]]);
});

test('a revision that replaces the edit during verification is reported as superseded with a failing status', async t => {
  const network = new Network();
  const { run } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  const replacement = sign({ kind: 3, tags: [['p', other]], content: '' }, T + 5);
  const send = async (url, event) => {
    const outcome = await network.send(url, event);
    if (url === URLS.at(-1)) for (const each of URLS) network.relay(each).events = [event, replacement];
    return outcome;
  };
  const result = await run(['follow', lkjsxc], { send });
  assert.equal(result.status, 'superseded');
  assert.equal(result.latest.id, replacement.id);
});

test('an edit converges through independent loopback relays', async t => {
  const { db } = stateFixture(t);
  initAccount(db);
  const base = sign({ kind: 0, tags: [], content: '{"name":"lava89"}' }, T - 100);
  const urls = [];
  for (let index = 0; index < 3; index++) {
    const stored = [base];
    urls.push(await loopback(t, (socket, [type, target, filter]) => {
      if (type === 'EVENT') {
        const replaced = stored.findIndex(event => event.kind === target.kind);
        stored.splice(replaced, replaced < 0 ? 0 : 1, target);
        return frame(socket, 'OK', target.id, true);
      }
      for (const event of stored) {
        if (filter.ids ? filter.ids.includes(event.id) : filter.kinds.includes(event.kind)) {
          frame(socket, 'EVENT', target, event);
        }
      }
      frame(socket, 'EOSE', target);
    }));
  }
  const signer = constrainedSigner(() => Buffer.from(secret), { author, wallClock: () => T });
  const result = await account(db, ['profile', 'nip05', 'lava89@example.invalid'], signer,
    { relays: urls, author, clock: () => T });
  assert.equal(result.status, 'converged');
  assert.equal(result.latest.agree, 3);
});
