import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '../nostr-enqueue.mjs';
import { ORIGIN } from './event.mjs';
import { publish } from './outbox.mjs';
import { MAX_BYTES, wireBytes } from './relay.mjs';
import { packet, stage } from './review.mjs';
import { constrainedSigner } from './signer.mjs';
import { releaseFixture, sourceFixture, stateFixture } from './test-fixture.mjs';

const host = revision => revision.slice(0, 32);

function announced(db, revision, deliveredAt) {
  db.prepare(`INSERT INTO announcements (revision, content, event_id, event, delivered_at)
    VALUES (?, ?, ?, ?, ?)`).run(revision, 'earlier note', revision.slice(0, 8).padEnd(64, 'e'), '{}', deliveredAt);
  db.prepare('INSERT INTO announcement_members VALUES (?, ?)').run(revision, revision);
  db.prepare('INSERT INTO coverage VALUES (?, ?)').run(revision, null);
}

const note = (release, batch, en) => ({ release, batch, source: 'claude', en, evidence: 'fixture writer' });

test('a draft of exactly 64 KiB with maximal prose stages and publishes within the relay frame; one byte more is refused', async t => {
  const { db, directory } = stateFixture(t);
  const { commit, git, listing } = sourceFixture(t);
  const options = { git, listing };
  const floor = commit('floor');
  releaseFixture(db, floor, 100);
  announced(db, floor, 110);
  const release = commit('release');
  releaseFixture(db, release, 200, host(floor));
  const facts = packet(db, release, options);
  const draft = { ...note(release, [], 'a'.repeat(1500)), ja: 'あ'.repeat(666) };
  const write = size => {
    const text = JSON.stringify(draft);
    const path = join(directory, 'draft.json');
    // JSON whitespace pads the reviewed file to the exact size without changing its value.
    writeFileSync(path, `${text}${' '.repeat(size - Buffer.byteLength(text))}`);
    const reviewPath = join(directory, 'review.json');
    writeFileSync(reviewPath, JSON.stringify({ reviewer: 'claude', verdict: 'approved',
      draft_sha256: sha256(readFileSync(path)), packet_sha256: facts.sha256, nip89: 'unchanged',
      evidence: 'fixture review' }));
    return [path, reviewPath];
  };
  assert.throws(() => stage(db, ...write(64 * 1024 + 1), options), /size limit/);
  const files = write(64 * 1024);
  assert.equal(readFileSync(files[0]).length, 64 * 1024);
  assert.equal(stage(db, ...files, options).alreadyStaged, false);
  const approval = JSON.parse(db.prepare('SELECT approval FROM announcements WHERE revision = ?').get(release).approval);
  assert.equal(approval.draft, readFileSync(files[0], 'utf8'));
  const secret = Buffer.alloc(32, 1);
  const signer = constrainedSigner(() => Buffer.from(secret),
    { author: Buffer.from(schnorr.getPublicKey(secret)).toString('hex'), wallClock: () => 500 });
  const sent = [];
  const delivered = await publish(db, release, signer.announcement, { relays: ['fixture'], clock: () => 500,
    read: async (relay, filter, match) => ({ relay, status: sent.some(match) ? 'exact-event' : 'complete' }),
    send: async (relay, event) => { sent.push(event); return { relay, status: 'accepted' }; } });
  assert.equal(delivered.status, 'delivered');
  assert.equal(sent[0].content, `${draft.en}\n\n${draft.ja}\n\n${ORIGIN}`);
  assert.ok(wireBytes(sent[0]) < MAX_BYTES / 4);
});

test('a reviewed draft that is not valid UTF-8 is refused instead of being silently repaired', t => {
  const { db, directory } = stateFixture(t);
  const path = join(directory, 'draft.json');
  writeFileSync(path, Buffer.concat([Buffer.from('{"en":"'), Buffer.from([0xff]), Buffer.from('"}')]));
  writeFileSync(join(directory, 'review.json'), '{}');
  assert.throws(() => stage(db, path, join(directory, 'review.json')), /encoded data was not valid|TypeError|invalid/i);
});
