import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { openState, sha256 } from '../nostr-enqueue.mjs';
import { initAccount } from './account.mjs';
import { MAX_BYTES, sendRelay, wireBytes } from './relay.mjs';
import * as signerModule from './signer.mjs';
import { stateFixture } from './test-fixture.mjs';
import { Network, T, URLS, author, friend, lkjsxc, noticeFile, other, secret, setup, sign } from './account-fixture.mjs';

const { constrainedSigner } = signerModule;

test('concurrent edits of one kind are serialized: the second refuses while the first holds the lock', async t => {
  const network = new Network();
  const { run, directory, rows } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  const second = openState(directory);
  t.after(() => second.close());
  const [one, two] = await Promise.allSettled([run(['follow', lkjsxc]), run(['follow', other], {}, second)]);
  assert.equal(one.value.status, 'converged');
  assert.match(two.reason.message, /holds this account and kind/);
  assert.equal((await run(['follow', other], {}, second)).status, 'converged');
  assert.deepEqual(JSON.parse(rows().at(-1).event).tags, [['p', friend], ['p', lkjsxc], ['p', other]]);
});

test('an owner that stalls past its lease is fenced out and sends nothing after a newer owner finishes', async t => {
  const network = new Network();
  const { run, directory, rows, time } = setup(t, network);
  network.seed(sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100000));
  let release;
  const stall = new Promise(resolve => (release = resolve));
  let preflighted = false;
  // The stalled owner's boundary read returns what relays held before the other owner wrote.
  const read = (url, filter, onEvent) => network.read(url, filter, onEvent, async () => {
    if (filter.ids) preflighted = true;
    else if (preflighted) await stall;
  });
  const stalled = run(['follow', lkjsxc], { read });
  while (!preflighted) await new Promise(resolve => setImmediate(resolve));
  time.now += 200;
  const second = openState(directory);
  t.after(() => second.close());
  const winner = await run(['follow', other], {}, second);
  assert.equal(winner.status, 'converged');
  release();
  await assert.rejects(stalled, /lost its lock/);
  assert.deepEqual([...new Set(network.sent.map(sent => sent.id))], [winner.id]);
  const loser = rows().find(row => row.id !== winner.id);
  assert.equal(loser.delivered_at, null);
  assert.ok(rows('account_attempts').filter(row => row.event === loser.id).every(row => row.sent_at === null));
});

test('a notice is one immutable intent: retries reuse its signed event and append one receipt per attempt', async t => {
  const network = new Network();
  const { run, rows, directory, keyLoads, time } = setup(t, network);
  const args = noticeFile(directory, 'Correction: a short notice.\n\n訂正：短いお知らせ。\n');
  network.set(URLS, { accept: false });
  const first = await run(['notice', ...args]);
  assert.equal(first.status, 'unconfirmed');
  const [firstAttempt] = rows('account_attempts');
  network.set(URLS.slice(0, 2), { accept: true });
  time.now += 30;
  const second = await run(['notice', ...args]);
  assert.deepEqual([second.status, second.holding], ['insufficient-quorum', 2]);
  network.set(URLS, { accept: true });
  time.now += 30;
  const third = await run(['notice', ...args]);
  assert.equal(third.status, 'converged');
  assert.equal(new Set([first.id, second.id, third.id]).size, 1);
  assert.equal(keyLoads.count, 1);
  const attempts = rows('account_attempts');
  assert.deepEqual(attempts.map(row => row.status), ['unconfirmed', 'insufficient-quorum', 'converged']);
  assert.deepEqual(attempts[0], firstAttempt);
  assert.equal(JSON.parse(rows()[0].event).content, 'Correction: a short notice.\n\n訂正：短いお知らせ。');
  network.sent.length = 0;
  assert.equal((await run(['notice', ...args])).status, 'converged');
  assert.equal(network.sent.length, 0);
});

test('an exact echo is a durable delivery fact that a failed later read never clears', async t => {
  const network = new Network();
  const { run, rows, directory, time } = setup(t, network);
  const args = noticeFile(directory, 'A notice.\n');
  // Attempt 1: one relay accepts, but every readback after the send fails.
  network.set(URLS.slice(1), { accept: false });
  let reads = 0;
  const failingAfter = (url, filter, onEvent) => {
    if (filter.ids && ++reads > URLS.length) return { relay: url, status: 'connection-error', count: 0 };
    return network.read(url, filter, onEvent);
  };
  assert.equal((await run(['notice', ...args], { read: failingAfter })).status, 'unconfirmed');
  const firstAttempt = rows('account_attempts')[0];
  // Attempt 2: the preflight finds the exact event; the readback after resending elsewhere fails again.
  reads = 0;
  time.now += 30;
  const second = await run(['notice', ...args], { read: failingAfter });
  assert.equal(second.status, 'insufficient-quorum');
  const deliveredAt = rows()[0].delivered_at;
  assert.equal(deliveredAt, T + 30);
  assert.deepEqual(rows('account_attempts')[0], firstAttempt);
  assert.equal(JSON.parse(rows('account_attempts')[1].preflight).filter(row => row.exact).length, 1);
  time.now += 30;
  await run(['notice', ...args], { read: () => ({ status: 'connection-error', count: 0 }) });
  assert.equal(rows()[0].delivered_at, deliveredAt);
  assert.equal(rows('account_attempts').length, 3);
});

test('notice and profile inputs refuse key material, control characters, bad UTF-8 and secret paths', async t => {
  const network = new Network();
  const { run, rows, directory, keyLoads } = setup(t, network);
  const reject = async (args, pattern) => assert.rejects(run(args), pattern);
  const keys = /without control characters or keys/;
  await reject(['notice', ...noticeFile(directory, `key nsec1${'q'.repeat(58)}\n`)], keys);
  await reject(['notice', ...noticeFile(directory, `key ${'0123456789abcdef'.repeat(4)}\n`)], keys);
  await reject(['notice', ...noticeFile(directory, 'bell \u0007\n')], keys);
  await reject(['notice', ...noticeFile(directory, ' leading space\n')], keys);
  const invalid = join(directory, 'invalid.txt');
  writeFileSync(invalid, Buffer.from([0x6f, 0x6b, 0xff, 0x0a]));
  await reject(['notice', invalid, sha256(Buffer.from([0x6f, 0x6b, 0xff, 0x0a]))], keys);
  const [path] = noticeFile(directory, 'A reviewed notice.\n');
  await reject(['notice', path, sha256(Buffer.from('A different notice.\n'))], /reviewed SHA-256/);
  mkdirSync(join(directory, 'secrets'));
  await reject(['notice', ...noticeFile(join(directory, 'secrets'), 'Looks public.\n')], /secrets directory/);
  const link = join(directory, 'link.txt');
  symlinkSync(path, link);
  await reject(['notice', link, sha256(Buffer.from('A reviewed notice.\n'))], /ELOOP|symbolic/i);
  await reject(['notice', ...noticeFile(directory, `${'x'.repeat(4097)}\n`)], /size limit/);
  const fields = /without control characters or keys/;
  await reject(['profile', 'about', `key ${'f'.repeat(64)}`], fields);
  await reject(['profile', 'about', `key NSEC1${'q'.repeat(58)}`], fields);
  await reject(['profile', 'about', 'tab\there'], fields);
  await reject(['profile', 'About', 'x'], fields);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
});

test('the signer exposes only constrained operations that build their own events from a verified base', () => {
  const time = T;
  let loads = 0;
  const signer = constrainedSigner(() => {
    loads++;
    return Buffer.from(secret);
  }, { author, wallClock: () => time });
  assert.equal(signerModule.signAccountEvent, undefined);
  assert.deepEqual(Object.keys(signerModule.accountSigner).sort(), ['follow', 'notice', 'profile']);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 100);
  // Caller-supplied tags, content or kinds have no way in.
  const event = signer.follow({ base, pubkey: lkjsxc, now: T, tags: [['t', 'spam']], content: 'x', kind: 1 });
  assert.deepEqual([event.kind, event.tags, event.content], [3, [['p', friend], ['p', lkjsxc]], '']);
  const forged = { ...base, tags: [['p', friend], ['t', 'injected']] };
  assert.throws(() => signer.follow({ base: forged, pubkey: lkjsxc, now: T }), /not a verified event/);
  const foreign = sign({ kind: 3, tags: [], content: '' }, T - 100, Buffer.alloc(32, 2));
  assert.throws(() => signer.follow({ base: foreign, pubkey: lkjsxc, now: T }), /not a verified event/);
  const profile = sign({ kind: 0, tags: [], content: '{"name":"x"}' }, T - 100);
  assert.throws(() => signer.follow({ base: profile, pubkey: lkjsxc, now: T }), /not a verified event/);
  assert.throws(() => signer.follow({ base, pubkey: friend, now: T }), /changes nothing/);
  assert.throws(() => signer.follow({ base, pubkey: lkjsxc, now: T + 601 }), /ten minutes/);
  assert.throws(() => signer.follow({ base, pubkey: lkjsxc, now: base.created_at }), /ten minutes|not after/);
  assert.throws(() => signer.profile({ base: profile, field: 'about', value: `${'a1'.repeat(32)}`, now: T }),
    /without control characters or keys/);
  // An unapproved kind-1: no reviewed digest, no signature.
  assert.throws(() => signer.notice({ bytes: Buffer.from('Hello\n'), digest: '0'.repeat(64), now: T }),
    /reviewed SHA-256/);
  // A release announcement needs its full release revision; a caller cannot repurpose it as a free kind-1.
  assert.throws(() => signer.announcement('Hello', 'not-a-revision', T), /approved release revision/);
  const loadsBefore = loads;
  // The signing key itself never goes out as a followed public key.
  assert.throws(() => signer.follow({ base, pubkey: secret.toString('hex'), now: T }), /could not sign/);
  assert.equal(loads, loadsBefore + 1);
  const huge = sign({ kind: 0, tags: [], content: JSON.stringify({ about: 'x'.repeat(MAX_BYTES - 400) }) }, T - 100);
  assert.throws(() => signer.profile({ base: huge, field: 'name', value: 'lava89', now: T }), /64 KiB/);
  assert.equal(loads, loadsBefore + 1);
});

test('an edit that would not fit a 64 KiB relay frame is refused before signing or storing', async t => {
  const network = new Network();
  const { run, rows, keyLoads } = setup(t, network);
  // Fits as UTF-8, but not once a relay escapes every non-ASCII character.
  const base = sign({ kind: 0, tags: [], content: JSON.stringify({ about: 'あ'.repeat(10900) }) }, T - 100);
  assert.ok(Buffer.byteLength(base.content) < MAX_BYTES);
  network.seed(base);
  await assert.rejects(run(['profile', 'name', 'lava89']), /64 KiB relay frame limit/);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
  const oversized = { ...base, content: 'x'.repeat(MAX_BYTES) };
  assert.ok(wireBytes(oversized) > MAX_BYTES);
  assert.deepEqual(await sendRelay('ws://127.0.0.1:9/', oversized), { relay: 'ws://127.0.0.1:9/', status: 'too-large' });
});

test('the first-schema rows migrate once with their signed bytes, delivery facts and receipts', t => {
  const { db } = stateFixture(t);
  db.exec(`CREATE TABLE account_events (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, kind INTEGER NOT NULL, base TEXT,
      event TEXT NOT NULL, signed_at INTEGER NOT NULL, status TEXT NOT NULL,
      preflight TEXT, acknowledgments TEXT, readbacks TEXT, delivered_at INTEGER
    ) STRICT;`);
  db.prepare("INSERT INTO releases VALUES (?, 1, '{}')").run('1'.repeat(40));
  db.prepare("INSERT INTO announcements (revision, content) VALUES (?, 'note')").run('1'.repeat(40));
  const base = sign({ kind: 0, tags: [], content: '{}' }, T - 100);
  const profile = sign({ kind: 0, tags: [], content: '{"nip05":"a@example.invalid"}' }, T);
  const stale = sign({ kind: 3, tags: [['p', friend]], content: '' }, T);
  const note = sign({ kind: 1, tags: [], content: 'A notice.' }, T);
  const insert = db.prepare('INSERT INTO account_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const receipt = JSON.stringify([{ relay: 'r', status: 'exact-event', exact: true }]);
  insert.run(profile.id, '["profile"]', 0, base.id, JSON.stringify(profile), T, 'delivered', '[]', '[]', receipt, T + 5);
  insert.run(stale.id, '["follow"]', 3, null, JSON.stringify(stale), T, 'stale', null, null, null, null);
  insert.run(note.id, '["notice"]', 1, null, JSON.stringify(note), T, 'delivered', receipt, null, receipt, T + 1);
  initAccount(db);
  initAccount(db);
  const events = db.prepare('SELECT * FROM account_events ORDER BY id').all();
  assert.deepEqual(events.map(row => [row.id, row.delivered_at, row.resolution]).sort(),
    [[profile.id, T + 5, null], [stale.id, null, 'voided'], [note.id, T + 1, null]].sort());
  assert.equal(events.find(row => row.id === profile.id).event, JSON.stringify(profile));
  assert.equal(events.find(row => row.id === note.id).intent, `notice:${sha256('A notice.')}`);
  const attempts = db.prepare('SELECT * FROM account_attempts ORDER BY id').all();
  assert.deepEqual(attempts.map(row => [row.event, row.status, row.readbacks]).sort(),
    [[profile.id, 'delivered', receipt], [stale.id, 'stale', null], [note.id, 'delivered', receipt]].sort());
  assert.deepEqual(db.prepare('SELECT kind, id FROM account_revisions').all().map(row => ({ ...row })),
    [{ kind: 0, id: profile.id }]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM announcements').get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'account_events_v1'").get().n, 0);
});
