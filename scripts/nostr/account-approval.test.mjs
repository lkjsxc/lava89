import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { sha256, transaction } from '../nostr-enqueue.mjs';
import { ORIGIN } from './event.mjs';
import { publish } from './outbox.mjs';
import { packet, stage } from './review.mjs';
import { releaseFixture, sourceFixture } from './test-fixture.mjs';
import { Network, T, URLS, friend, noticeFile, reviewFile, setup, sign } from './account-fixture.mjs';

// A verified release staged through the real review path from a draft and its Claude review.
function staged(t, db, directory, en = 'A release note.') {
  const { commit, git, listing } = sourceFixture(t);
  const release = commit('release');
  releaseFixture(db, release, 100);
  const draftPath = join(directory, 'draft.json');
  writeFileSync(draftPath, JSON.stringify({ release, batch: [], source: 'claude', en, evidence: 'fixture' }));
  const reviewPath = join(directory, 'draft.review.json');
  writeFileSync(reviewPath, JSON.stringify({ reviewer: 'claude', verdict: 'approved', nip89: 'unchanged',
    draft_sha256: sha256(readFileSync(draftPath)), packet_sha256: packet(db, release, { git, listing }).sha256,
    evidence: 'fixture review' }));
  stage(db, draftPath, reviewPath, { git, listing });
  return release;
}

test('kind-1 signing needs an approved record: unapproved, out-of-window and altered input are refused', t => {
  const { signer, directory, keyLoads } = setup(t);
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

  assert.equal(keyLoads.count, 1);
});

test('an announcement signs only the row staging wrote, read by the signer inside the claim transaction', t => {
  const { db, directory, signer, keyLoads } = setup(t);
  const release = staged(t, db, directory);
  const row = db.prepare('SELECT * FROM announcements WHERE revision = ?').get(release);
  const sign = () => transaction(db, () => signer.announcement(db, release, T));
  // The old record API: a caller-built object is not a store, whatever it contains.
  assert.throws(() => signer.announcement(row, T), /approved release draft staged here/);
  assert.throws(() => signer.announcement(db, release, T), /approved release draft staged here/);
  // A valid-shaped approval of another verified release, written without staging: no members or coverage.
  const forged = commitless(db, row, '2'.repeat(40));
  assert.throws(() => transaction(db, () => signer.announcement(db, forged, T)), /approved release draft staged here/);
  const approval = JSON.parse(row.approval);
  const tamper = changes => db.prepare('UPDATE announcements SET approval = ?, content = ?, approved_at = ? ' +
    'WHERE revision = ?').run(JSON.stringify({ ...approval, ...changes.approval }), changes.content ?? row.content,
  changes.approved_at === undefined ? row.approved_at : changes.approved_at, release);
  const refusals = [
    { approval: { review: { ...approval.review, packet_sha256: undefined } } },
    { approval: { review: { ...approval.review, nip89: undefined } } },
    { approval: { review: { ...approval.review, evidence: '' } } },
    { approval: { facts: { ...approval.facts, batch: ['3'.repeat(40)] } } },
    { approval: { facts: { ...approval.facts, sha256: '0'.repeat(64) } } },
    { approval: { facts: undefined } },
    { approved_at: null },
    { content: `Something else.\n\n${ORIGIN}` },
  ];
  for (const changes of refusals) {
    tamper(changes);
    assert.throws(sign, /approved release draft staged here/);
  }
  tamper({});
  db.prepare('DELETE FROM coverage WHERE announcement = ?').run(release);
  assert.throws(sign, /approved release draft staged here/);
  db.prepare('INSERT INTO coverage VALUES (?, NULL)').run(release);
  assert.throws(() => transaction(db, () => signer.announcement(db, release, T + 601)), /ten minutes/);
  assert.equal(keyLoads.count, 0);

  const event = sign();
  assert.equal(event.content, `A release note.\n\n${ORIGIN}`);
  assert.deepEqual(event.tags, [['r', `https://github.com/lkjsxc/lava89/commit/${release}`]]);
  assert.equal(keyLoads.count, 1);
});

test('a staged announcement with key-like text is refused before a key is loaded, and publish signs once', async t => {
  const { db, directory, signer, keyLoads } = setup(t);
  const release = staged(t, db, directory);
  const sent = [];
  const result = await publish(db, release, signer.announcement, { relays: ['fixture'], clock: () => T,
    read: async (relay, filter, match) => ({ relay, status: sent.some(match) ? 'exact-event' : 'complete' }),
    send: async (relay, event) => { sent.push(event); return { relay, status: 'accepted' }; } });
  assert.equal(result.status, 'delivered');
  assert.equal(sent[0].content, `A release note.\n\n${ORIGIN}`);
  assert.equal(keyLoads.count, 1);
  // Staging allows a bare 64-digit hex run in prose; the signer's public-text rule refuses it.
  const other = setup(t);
  const keyLike = staged(t, other.db, other.directory, `See ${'ab'.repeat(32)}.`);
  assert.throws(() => transaction(other.db, () => other.signer.announcement(other.db, keyLike, T)),
    /control characters or keys/);
  assert.equal(other.keyLoads.count, 0);
});

// A copy of a staged row for another verified release, with its draft, review and packet facts rewritten so every
// hash and binding matches; only staging itself is missing.
function commitless(db, row, revision) {
  releaseFixture(db, revision, 200);
  const approval = JSON.parse(row.approval);
  const draft = JSON.stringify({ ...JSON.parse(approval.draft), release: revision });
  const receipt = JSON.parse(db.prepare('SELECT receipt FROM releases WHERE revision = ?').get(revision).receipt);
  const { sha256: ignored, ...facts } = { ...approval.facts, release: receipt };
  const packetSha256 = sha256(JSON.stringify(facts));
  const forged = { draft, review: { ...approval.review, draft_sha256: sha256(draft), packet_sha256: packetSha256 },
    facts: { sha256: packetSha256, ...facts } };
  db.prepare('INSERT INTO announcements (revision, draft_sha256, approval, content, approved_at) VALUES (?, ?, ?, ?, ?)')
    .run(revision, sha256(draft), JSON.stringify(forged), row.content, row.approved_at);
  return revision;
}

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
