import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { APP, HANDLER, LEGACY_HANDLER, NPUB, ORIGIN } from './event.mjs';
import { acknowledgeFeedback, listen } from './listen.mjs';
import { readRelay } from './relay.mjs';
import { frame, loopback, signed, stateFixture } from './test-fixture.mjs';

const now = 1795240000;

test('advertised search and structured reads produce one deduplicated local backlog without any writes to relays', async t => {
  const { directory, db } = stateFixture(t);
  const seen = [];
  const about = signed(`lkjstrを試しました (${ORIGIN}/n/example)\n${NPUB}`,
    'mention', now - 60, { tags: [['p', APP]] });
  const invalid = { ...signed('lkjstr bad', 'invalid', now - 60), sig: '0'.repeat(128) };
  const spoof = signed('Example https://lkjstr.lkjsxc.com.example.org/', 'bad-host', now - 60);
  const unstated = signed('Some other app', 'other', now - 60);
  const old = signed('lkjstr old', 'old', now - 86400);
  const send = name => (socket, [type, sub, filter]) => {
    seen.push({ name, type, filter });
    if (type !== 'REQ') return;
    if (filter.search === 'lkjstr') frame(socket, 'EVENT', sub, invalid);
    for (const event of [about, spoof, unstated, old]) frame(socket, 'EVENT', sub, event);
    frame(socket, 'EOSE', sub);
  };
  const searchRelay = await loopback(t, send('search'));
  const baseRelay = await loopback(t, send('plain'), [1, 11]);
  const options = { relays: [searchRelay, baseRelay], clock: () => now };
  const outcome = await listen(db, directory, options);
  assert.equal(outcome.uniqueThisRun, 1);
  assert.equal(outcome.incomplete, 1);
  assert.ok(seen.every(row => row.type === 'REQ'));
  assert.ok(seen.filter(row => row.filter['#a']).every(row =>
    JSON.stringify(row.filter['#a']) === JSON.stringify([HANDLER, LEGACY_HANDLER])));
  assert.ok(seen.filter(row => row.name === 'plain').every(row => !row.filter.search));
  assert.deepEqual(seen.filter(row => row.name === 'search' && row.filter.search).map(row => row.filter.search),
    ['lkjstr', NPUB, APP, 'lkjstr.lkjsxc.com', 'lava89', 'lava89.lkjsxc.com']);
  const digest = JSON.parse(readFileSync(join(directory, 'feedback.json'), 'utf8'));
  assert.equal(digest.total, 1);
  assert.equal(digest.backlog[0].id, about.id);
  assert.deepEqual(digest.backlog[0].relays, [searchRelay, baseRelay].sort());
  assert.deepEqual(digest.backlog[0].matches, ['app-tag', 'link', 'name', 'npub']);
  const cursor = db.prepare('SELECT lane, frontier FROM feedback_cursor WHERE relay = ?').all(searchRelay);
  assert.equal(cursor.find(row => row.lane === 'search-name').frontier, now - 6 * 3600);
  assert.equal(cursor.find(row => row.lane === 'search-npub').frontier, now - 30);
  assert.equal(acknowledgeFeedback(db, [about.id]).acknowledged, 1);
  await listen(db, directory, options);
  assert.equal(JSON.parse(readFileSync(join(directory, 'feedback.json'), 'utf8')).total, 0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM feedback').get().count, 1);
});

test('saturation shortens only its own lane, and a bounded later EOSE advances it', async t => {
  const { directory, db } = stateFixture(t);
  let dense = true;
  const relay = await loopback(t, (socket, [type, sub, filter]) => {
    assert.equal(type, 'REQ');
    const saturation = dense && filter['#p'];
    if (saturation) for (let index = 0; index < filter.limit; ++index) frame(socket, 'EVENT', sub, null);
    frame(socket, 'EOSE', sub);
  }, []);
  const options = { relays: [relay], clock: () => now };
  await listen(db, directory, options);
  let saved = db.prepare('SELECT lane, frontier, width FROM feedback_cursor').all();
  assert.equal(saved.find(row => row.lane === 'app-tag').width, 3 * 3600);
  assert.equal(saved.find(row => row.lane === 'app-tag').frontier, now - 6 * 3600);
  assert.equal(saved.find(row => row.lane === 'handler').frontier, now - 30);
  dense = false;
  await listen(db, directory, options);
  saved = db.prepare('SELECT lane, frontier, width FROM feedback_cursor').all();
  assert.equal(saved.find(row => row.lane === 'app-tag').frontier, now - 3 * 3600);
  assert.equal(saved.find(row => row.lane === 'app-tag').width, 6 * 3600);
});

test('feedback accepts a large signed article and advances at EOSE while ordinary reads stay bounded', async t => {
  const { directory, db } = stateFixture(t);
  const article = signed(`lava89 ${'x'.repeat(124000)}`, 'article', now - 60, { kind: 30023 });
  const relay = await loopback(t, (socket, [type, sub, filter]) => {
    assert.equal(type, 'REQ');
    if (filter.search === 'lava89') frame(socket, 'EVENT', sub, article);
    frame(socket, 'EOSE', sub);
  });
  const ordinary = await readRelay(relay, { search: 'lava89', limit: 60 }, () => assert.fail());
  assert.equal(ordinary.status, 'frame-too-large');
  await listen(db, directory, { relays: [relay], searchOnly: [relay], clock: () => now });
  const digest = JSON.parse(readFileSync(join(directory, 'feedback.json'), 'utf8'));
  const row = digest.reports[0].results.find(row => row.lane === 'search-lava-name');
  assert.equal(row.status, 'complete');
  assert.equal(row.count, 1);
  assert.equal(row.nextFrontier, now - 30);
  assert.deepEqual(digest.backlog.map(item => item.id), [article.id]);
  assert.equal(digest.backlog[0].excerpt.length, 260);
});

test('oversized relay frames are cut off without advancing the lane', async t => {
  const { directory, db } = stateFixture(t);
  const relay = await loopback(t, socket => socket.send('x'.repeat(128 * 1024 + 1)), []);
  await listen(db, directory, { relays: [relay], clock: () => now });
  const digest = JSON.parse(readFileSync(join(directory, 'feedback.json'), 'utf8'));
  assert.ok(digest.reports[0].results.every(row => row.status === 'frame-too-large'));
  assert.ok(digest.reports[0].results.every(row => row.frontier === row.nextFrontier));
});

test('a dedicated search relay receives only advertised search and no requests when unavailable', async t => {
  const { directory, db } = stateFixture(t);
  const requests = [];
  const relay = await loopback(t, (socket, [type, sub, filter]) => {
    requests.push({ type, filter });
    frame(socket, 'EOSE', sub);
  });
  const options = { relays: [relay], searchOnly: [relay], clock: () => now };
  await listen(db, directory, options);
  assert.equal(requests.length, 6);
  assert.ok(requests.every(row => row.type === 'REQ' && row.filter.search));
  requests.length = 0;
  await listen(db, directory, { ...options, info: async () => 'unavailable' });
  assert.equal(requests.length, 0);
});

test('Ditto uses one explicitly scoped tag read for identical identifier windows, other searches stay literal', async t => {
  const { directory, db } = stateFixture(t);
  const ditto = 'wss://relay.ditto.pub/';
  const other = 'wss://search.nos.today/';
  const tagged = signed(`nostr:${NPUB} ${APP}`, 'tagged', now - 60, { tags: [['p', APP]] });
  const bare = signed(APP, 'literal', now - 60);
  const requests = [];
  const read = async (relay, filter, receive) => {
    requests.push({ relay, filter });
    if (relay === ditto && [NPUB, APP].includes(filter.search)) {
      return { relay, status: 'saturated', count: filter.limit };
    }
    const event = filter['#p']?.includes(APP) ? tagged : filter.search === APP ? bare : null;
    if (event) receive(event);
    return { relay, status: 'complete', count: event ? 1 : 0 };
  };
  const result = await listen(db, directory, { relays: [ditto, other], info: async () => 'advertised',
    clock: () => now, read });
  assert.equal(result.incomplete, 0);
  const digest = JSON.parse(readFileSync(result.path, 'utf8'));
  const [local, remote] = digest.reports;
  const searches = relay => requests.filter(row => row.relay === relay && row.filter.search)
    .map(row => row.filter.search);
  assert.deepEqual(searches(ditto), ['lkjstr', 'lkjstr.lkjsxc.com', 'lava89', 'lava89.lkjsxc.com']);
  assert.deepEqual(searches(other), ['lkjstr', NPUB, APP, 'lkjstr.lkjsxc.com', 'lava89', 'lava89.lkjsxc.com']);
  assert.equal(requests.filter(row => row.filter['#p']).length, 1);
  assert.deepEqual(local.results.filter(row => row.coverage === 'p-tag-only').map(row => row.lane),
    ['search-npub', 'search-hex']);
  assert.ok(remote.results.every(row => !row.coverage));
  for (const name of ['search-npub', 'search-hex']) {
    const row = local.results.find(row => row.lane === name);
    assert.equal(row.status, 'complete');
    assert.equal(row.count, 1);
    assert.equal(row.nextFrontier, now - 30);
  }
  assert.equal(digest.total, 2);
  assert.deepEqual(digest.backlog.find(item => item.id === tagged.id).matches, ['app-tag', 'hex', 'npub']);
  assert.deepEqual(digest.backlog.find(item => item.id === bare.id).relays, [other]);
});

test('Ditto identifier cursors require their own clean time range even when the current tag read succeeds', async t => {
  const { directory, db } = stateFixture(t);
  const relay = 'wss://relay.ditto.pub/';
  const start = now - 48 * 3600;
  const options = { relays: [relay], clock: () => now, info: async () => 'advertised' };
  await listen(db, directory, { ...options, relays: [] });
  const insert = db.prepare('INSERT INTO feedback_cursor VALUES (?, ?, ?, 900)');
  for (const lane of ['search-npub', 'search-hex']) insert.run(relay, lane, start);
  const old = signed('mention', 'old', start + 900, { tags: [['p', APP]] });
  let invalid = true;
  const windows = [];
  const read = async (relay, filter, receive) => {
    if (filter['#p']) windows.push([filter.since, filter.until]);
    if (filter['#p'] && filter.since === start) {
      receive(invalid ? { ...old, sig: '0'.repeat(128) } : old);
      return { relay, status: 'complete', count: 1 };
    }
    return { relay, status: 'complete', count: 0 };
  };
  const cursors = () => db.prepare("SELECT frontier FROM feedback_cursor WHERE lane IN ('search-npub', 'search-hex')")
    .all().map(row => row.frontier);
  const failed = await listen(db, directory, { ...options, read });
  assert.equal(failed.incomplete, 2);
  assert.equal(failed.uniqueThisRun, 0);
  assert.deepEqual(cursors(), [start, start]);
  assert.deepEqual(windows, [[now - 21600 - 600, now - 30], [start, start + 900]]);
  invalid = false;
  const recovered = await listen(db, directory, { ...options, read });
  assert.equal(recovered.incomplete, 0);
  assert.equal(recovered.uniqueThisRun, 1);
  assert.deepEqual(cursors(), [start + 900, start + 900]);
});
