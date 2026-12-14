import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { schnorr } from '@noble/curves/secp256k1.js';
import { account, initAccount } from './account.mjs';
import { eventDigest } from './event.mjs';
import { frame, loopback, stateFixture } from './test-fixture.mjs';

const secret = Buffer.alloc(32, 1);
const author = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
const friend = 'a'.repeat(64);
const lkjsxc = '040abd2000fac6d8e996693064edb89d58e132dfe553d295e36dff829e92cb38';

function sign({ kind, tags, content }, created_at) {
  const event = { pubkey: author, kind, created_at, tags, content };
  const digest = eventDigest(event);
  return { ...event, id: digest.toString('hex'), sig: Buffer.from(schnorr.sign(digest, secret)).toString('hex') };
}

// One in-memory relay shared by every socket: REQ by author/kind or by ID, EVENT stores and acknowledges.
async function relays(t, count, initial = [], { accept = true, onSend } = {}) {
  const stored = [...initial];
  const urls = [];
  for (let index = 0; index < count; index++) {
    urls.push(await loopback(t, (socket, [type, target, filter]) => {
      if (type === 'EVENT') {
        onSend?.(target, stored);
        if (accept && !stored.some(event => event.id === target.id)) stored.push(target);
        return frame(socket, 'OK', target.id, accept);
      }
      for (const event of stored) {
        if (filter.ids ? filter.ids.includes(event.id) : filter.kinds.includes(event.kind)) {
          frame(socket, 'EVENT', target, event);
        }
      }
      frame(socket, 'EOSE', target);
    }));
  }
  return { urls, stored };
}

function setup(t) {
  const { db, directory } = stateFixture(t);
  initAccount(db);
  let signs = 0;
  const counted = (...args) => { signs++; return sign(...args); };
  return { db, directory, counted, signs: () => signs };
}

const options = urls => ({ relays: urls, author, clock: () => 1797200000 });

test('a profile edit changes one field, keeps every other field, tags and order, and reads back as latest', async t => {
  const { db, counted, signs } = setup(t);
  const metadata = { name: 'lava89', about: 'A client', picture: 'https://example.invalid/p.png', banner: 'b',
    website: 'https://example.invalid', nip05: 'old@example.invalid', custom: { nested: true } };
  const base = sign({ kind: 0, tags: [['alt', 'profile']], content: JSON.stringify(metadata) }, 1797100000);
  const older = sign({ kind: 0, tags: [], content: '{"name":"old"}' }, 1797000000);
  const { urls } = await relays(t, 3, [older, base]);
  const result = await account(db, ['profile', 'nip05', 'lava89@example.invalid'], counted, options(urls));
  assert.equal(result.status, 'delivered');
  assert.equal(result.base, base.id);
  assert.equal(result.latest.id, result.id);
  const event = JSON.parse(db.prepare('SELECT event FROM account_events WHERE id = ?').get(result.id).event);
  assert.deepEqual(event.tags, base.tags);
  assert.equal(event.content, JSON.stringify({ ...metadata, nip05: 'lava89@example.invalid' }));
  assert.deepEqual(Object.keys(JSON.parse(event.content)), Object.keys(metadata));
  assert.equal(signs(), 1);
  const again = await account(db, ['profile', 'nip05', 'lava89@example.invalid'], counted, options(urls));
  assert.equal(again.status, 'delivered');
  assert.equal(signs(), 1);
});

test('a follow appends one p tag after every existing tag and never duplicates it', async t => {
  const { db, counted, signs } = setup(t);
  const tags = [['p', friend, 'wss://relay.example.invalid/', 'pet'], ['t', 'nostr']];
  const base = sign({ kind: 3, tags, content: '{"wss://relay.example.invalid/":{"read":true}}' }, 1797100000);
  const { urls } = await relays(t, 3, [base]);
  const result = await account(db, ['follow', lkjsxc], counted, options(urls));
  assert.equal(result.status, 'delivered');
  const event = JSON.parse(db.prepare('SELECT event FROM account_events WHERE id = ?').get(result.id).event);
  assert.deepEqual(event.tags, [...tags, ['p', lkjsxc]]);
  assert.equal(event.content, base.content);
  assert.equal(event.created_at, 1797200000);
  db.exec('DELETE FROM account_events');
  const repeat = await account(db, ['follow', lkjsxc], counted, options(urls));
  assert.equal(repeat.status, 'unchanged');
  assert.equal(signs(), 1);
});

test('a follow starts a contact list when none exists on any answering relay', async t => {
  const { db, counted } = setup(t);
  const { urls } = await relays(t, 3);
  const result = await account(db, ['follow', lkjsxc], counted, options(urls));
  assert.equal(result.status, 'delivered');
  assert.equal(result.base, null);
  const event = JSON.parse(db.prepare('SELECT event FROM account_events').get().event);
  assert.deepEqual(event.tags, [['p', lkjsxc]]);
});

test('edits refuse without a relay quorum and never create a profile from nothing', async t => {
  const { db, counted, signs } = setup(t);
  const { urls } = await relays(t, 2);
  await assert.rejects(account(db, ['follow', lkjsxc], counted, options(urls)), /need 3/);
  const full = await relays(t, 3);
  await assert.rejects(account(db, ['profile', 'nip05', 'x@example.invalid'], counted, options(full.urls)),
    /No profile found/);
  assert.equal(signs(), 0);
});

test('a newer revision that appears after signing stops the send and the stale event is never retried', async t => {
  const { db, counted } = setup(t);
  const base = sign({ kind: 3, tags: [['p', friend]], content: '' }, 1797100000);
  const { urls, stored } = await relays(t, 3, [base]);
  const sent = [];
  let raced = false;
  const racing = (...args) => {
    const event = counted(...args);
    if (!raced) {
      raced = true;
      stored.push(sign({ kind: 3, tags: [['p', friend], ['p', 'b'.repeat(64)]], content: '' }, 1797150000));
    }
    return event;
  };
  const send = async (relay, event) => { sent.push(event); return { relay, status: 'accepted' }; };
  await assert.rejects(account(db, ['follow', lkjsxc], racing, { ...options(urls), send }), /newer revision/);
  assert.equal(sent.length, 0);
  assert.equal(db.prepare('SELECT status FROM account_events').get().status, 'stale');
  const retried = await account(db, ['follow', lkjsxc], counted, options(urls));
  assert.equal(retried.status, 'delivered');
  const event = JSON.parse(db.prepare("SELECT event FROM account_events WHERE status = 'delivered'").get().event);
  assert.deepEqual(event.tags, [['p', friend], ['p', 'b'.repeat(64)], ['p', lkjsxc]]);
});

test('an unconfirmed notice is retried with the same signed event instead of being signed again', async t => {
  const { db, directory, counted, signs } = setup(t);
  const path = join(directory, 'notice.txt');
  writeFileSync(path, 'Correction: a short notice.\n\n訂正：短いお知らせ。\n');
  const refused = await relays(t, 2, [], { accept: false });
  const first = await account(db, ['notice', path], counted, options(refused.urls));
  assert.equal(first.status, 'unconfirmed');
  const { urls } = await relays(t, 2);
  const second = await account(db, ['notice', path], counted, options(urls));
  assert.equal(second.status, 'delivered');
  assert.equal(second.id, first.id);
  assert.equal(signs(), 1);
  const event = JSON.parse(db.prepare('SELECT event FROM account_events').get().event);
  assert.equal(event.content, 'Correction: a short notice.\n\n訂正：短いお知らせ。');
  writeFileSync(path, 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq');
  await assert.rejects(account(db, ['notice', path], counted, options(urls)), /without control characters or keys/);
});
