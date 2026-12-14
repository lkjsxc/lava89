import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { sha256 } from '../nostr-enqueue.mjs';
import { ORIGIN } from './event.mjs';
import { Network, T, URLS, friend, noticeFile, reviewFile, setup, sign } from './account-fixture.mjs';

function release(changes = {}, en = 'A release note.') {
  const revision = '1'.repeat(40);
  const draft = JSON.stringify({ release: revision, batch: [], source: 'claude', en, evidence: 'fixture' });
  const hash = sha256(draft);
  const approval = { draft, review: { reviewer: 'claude', verdict: 'approved', draft_sha256: hash } };
  return { revision, draft_sha256: hash, approval: JSON.stringify(approval), content: `${en}\n\n${ORIGIN}`, ...changes };
}

test('kind-1 signing needs an approved record: unapproved, out-of-window and altered input are refused', t => {
  const { signer, directory, keyLoads, time } = setup(t);
  const [file, review] = noticeFile(directory, 'A reviewed notice.\n');
  const note = signer.notice({ file, review, now: T });
  assert.deepEqual([note.kind, note.tags, note.content], [1, [], 'A reviewed notice.']);
  const digest = sha256(Buffer.from('A reviewed notice.\n'));
  // A well-formed review that does not approve these bytes authorizes nothing.
  for (const changes of [{ verdict: 'rejected' }, { reviewer: 'gemini' }, { evidence: '' }, { notice_sha256: 'x' }]) {
    const unapproved = reviewFile(directory, digest, 'unapproved.json', changes);
    assert.throws(() => signer.notice({ file, review: unapproved, now: T }), /Claude approval/);
  }
  assert.throws(() => signer.notice({ file, review: reviewFile(directory, sha256('other'), 'other.json'), now: T }),
    /reviewed SHA-256/);
  assert.throws(() => signer.notice({ file, review, now: T + 601 }), /ten minutes/);
  writeFileSync(file, 'An altered notice.\n');
  assert.throws(() => signer.notice({ file, review, now: T }), /reviewed SHA-256/);
  assert.equal(keyLoads.count, 1);

  time.now = 500;
  const announcement = signer.announcement(release(), 500);
  assert.equal(announcement.content, `A release note.\n\n${ORIGIN}`);
  assert.deepEqual(announcement.tags, [['r', `https://github.com/lkjsxc/lava89/commit/${'1'.repeat(40)}`]]);
  const approved = JSON.parse(release().approval);
  const refusals = [
    [release({ content: `Something else.\n\n${ORIGIN}` }), /differs from its approved draft/],
    [release({ approval: null }), /approved release draft/],
    [release({ approval: JSON.stringify({ ...approved, review: { ...approved.review, verdict: 'rejected' } }) }),
      /approved release draft/],
    [release({ revision: '2'.repeat(40) }), /approved release draft/],
    [release({ draft_sha256: '0'.repeat(64) }), /approved release draft/],
    [release({}, `See ${'ab'.repeat(32)}.`), /control characters or keys/],
  ];
  for (const [record, pattern] of refusals) assert.throws(() => signer.announcement(record, 500), pattern);
  assert.throws(() => signer.announcement(release(), 500 + 601), /ten minutes/);
  assert.throws(() => signer.announcement(release(), 'now'), /ten minutes/);
  assert.equal(keyLoads.count, 2);
});

test('notice artifacts open without any symbolic link on their path and must be regular files', async t => {
  const network = new Network();
  const { run, rows, directory, keyLoads } = setup(t, network);
  const real = join(directory, 'real');
  mkdirSync(real);
  noticeFile(real, 'A reviewed notice.\n');
  symlinkSync(real, join(directory, 'alias'));
  const aliased = ['alias/notice.txt', 'alias/notice.txt.review.json'].map(name => join(directory, name));
  await assert.rejects(run(['notice', ...aliased]), /symbolic link/);
  await assert.rejects(run(['notice', join(real, 'notice.txt'), aliased[1]]), /symbolic link/);
  // A public-looking alias of a secrets directory is still a link.
  mkdirSync(join(directory, 'secrets'));
  noticeFile(join(directory, 'secrets'), 'Looks public.\n');
  symlinkSync(join(directory, 'secrets'), join(directory, 'public'));
  await assert.rejects(run(['notice', ...['notice.txt', 'notice.txt.review.json']
    .map(name => join(directory, 'public', name))]), /symbolic link/);
  await assert.rejects(run(['notice', real, join(real, 'notice.txt.review.json')]), /regular evidence file/);
  await assert.rejects(run(['notice', '/dev/null', join(real, 'notice.txt.review.json')]), /regular evidence file/);
  assert.equal(keyLoads.count, 0);
  assert.deepEqual(rows(), []);
  assert.equal((await run(['notice', join(real, 'notice.txt'), join(real, 'notice.txt.review.json')])).status,
    'converged');
});

// A store in the first schema, holding `rows` of [event, status, preflight, acknowledgments, readbacks, delivered_at].
const legacy = rows => db => {
  db.exec(`CREATE TABLE account_events (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, kind INTEGER NOT NULL, base TEXT,
      event TEXT NOT NULL, signed_at INTEGER NOT NULL, status TEXT NOT NULL,
      preflight TEXT, acknowledgments TEXT, readbacks TEXT, delivered_at INTEGER
    ) STRICT;`);
  const insert = db.prepare('INSERT INTO account_events VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)');
  for (const [event, ...rest] of rows) {
    insert.run(event.id, '["legacy"]', event.kind, JSON.stringify(event), event.created_at, ...rest);
  }
};
const exact = JSON.stringify([{ relay: URLS[0], status: 'exact-event', exact: true }]);
const missed = JSON.stringify([{ relay: URLS[0], status: 'complete', exact: false }]);
const accepted = JSON.stringify([{ relay: URLS[0], status: 'accepted' }]);

test('a migrated store with two copies of one notice resends only the copy that may be public', async t => {
  const network = new Network();
  const earlier = sign({ kind: 1, tags: [], content: 'A notice.' }, T - 20);
  const later = sign({ kind: 1, tags: [], content: 'A notice.' }, T - 10);
  // The later copy's exact preflight echo survives although the first schema cleared its delivered_at.
  const { run, rows, directory, keyLoads } = setup(t, network, legacy([
    [earlier, 'signed', null, null, null, null], [later, 'unconfirmed', exact, null, missed, null]]));
  assert.equal(rows().find(row => row.id === later.id).delivered_at, T - 10);
  network.seed(later, URLS.slice(0, 2));
  const result = await run(['notice', ...noticeFile(directory, 'A notice.\n')]);
  assert.deepEqual([result.id, result.status], [later.id, 'converged']);
  assert.deepEqual(network.sent.map(sent => [sent.url, sent.id]), URLS.slice(2).map(url => [url, later.id]));
  assert.equal(keyLoads.count, 0);
});

test('a migrated store with two possibly public copies of one notice refuses to send either', async t => {
  const network = new Network();
  const one = sign({ kind: 1, tags: [], content: 'A notice.' }, T - 20);
  const two = sign({ kind: 1, tags: [], content: 'A notice.' }, T - 10);
  const { run, rows, directory } = setup(t, network, legacy([
    [one, 'unconfirmed', missed, accepted, missed, null], [two, 'sending', missed, null, null, null]]));
  const args = noticeFile(directory, 'A notice.\n');
  await assert.rejects(run(['notice', ...args]), /Several signed copies of this notice may already be public/);
  assert.equal(network.sent.length, 0);
  assert.equal(rows('account_attempts').length, 2);
});

test('a first-schema edit with an exact echo but no delivered_at migrates as delivered and is never voided', t => {
  const stale = sign({ kind: 3, tags: [['p', friend]], content: '' }, T - 10);
  const unsent = sign({ kind: 3, tags: [], content: '' }, T - 20);
  const { rows, db } = setup(t, new Network(), legacy([
    [unsent, 'stale', null, null, null, null], [stale, 'stale', missed, null, exact, null]]));
  const migrated = Object.fromEntries(rows().map(row => [row.id, [row.delivered_at, row.resolution]]));
  assert.deepEqual(migrated, { [stale.id]: [T - 10, null], [unsent.id]: [null, 'voided'] });
  assert.equal(db.prepare('SELECT id FROM account_revisions WHERE kind = 3').get().id, stale.id);
  const attempt = rows('account_attempts').find(row => row.event === stale.id);
  assert.deepEqual([attempt.sent_at, attempt.readbacks], [T - 10, exact]);
});
