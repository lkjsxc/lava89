import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '../nostr-enqueue.mjs';
import { account, initAccount, newer } from './account.mjs';
import { eventDigest } from './event.mjs';
import { constrainedSigner } from './signer.mjs';
import { stateFixture } from './test-fixture.mjs';

export const secret = Buffer.alloc(32, 1);
export const author = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
export const friend = 'a'.repeat(64);
export const other = 'b'.repeat(64);
export const lkjsxc = '040abd2000fac6d8e996693064edb89d58e132dfe553d295e36dff829e92cb38';
export const T = 1797200000;
export const URLS = [1, 2, 3, 4, 5].map(index => `wss://r${index}.invalid/`);

export function sign({ kind, tags, content }, created_at, key = secret) {
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const event = { pubkey, kind, created_at, tags, content };
  const digest = eventDigest(event);
  return { ...event, id: digest.toString('hex'), sig: Buffer.from(schnorr.sign(digest, key)).toString('hex') };
}

// Independent in-memory relays: each holds its own events, keeps only the newest replaceable revision it accepts
// and can be down, refuse writes or time out after streaming what it has.
export class Network {
  constructor(urls = URLS) {
    this.relays = new Map(urls.map(url => [url, { events: [], mode: 'ok', accept: true }]));
    this.sent = [];
    this.urls = urls;
  }

  relay(url) {
    return this.relays.get(url);
  }

  seed(event, urls = this.urls) {
    for (const url of urls) this.relay(url).events.push(event);
  }

  set(urls, changes) {
    for (const url of urls) Object.assign(this.relay(url), changes);
  }

  read = async (url, filter, onEvent, gate) => {
    const relay = this.relay(url);
    if (relay.mode === 'down') return { relay: url, status: 'connection-error', count: 0 };
    const matches = relay.events.filter(event => (filter.ids ? filter.ids.includes(event.id)
      : filter.kinds.includes(event.kind) && filter.authors.includes(event.pubkey)))
      .sort((left, right) => (newer(left, right) ? -1 : 1));
    await gate?.(url, filter);
    let count = 0;
    for (const event of matches) {
      const over = ++count > filter.limit;
      if (onEvent(structuredClone(event))) return { relay: url, status: 'exact-event', count };
      if (over) return { relay: url, status: 'saturated', count };
    }
    return { relay: url, status: relay.mode === 'timeout' ? 'timeout' : 'complete', count };
  };

  send = async (url, event) => {
    const relay = this.relay(url);
    this.sent.push({ url, id: event.id });
    if (relay.mode === 'down') return { relay: url, status: 'connection-error' };
    if (!relay.accept) return { relay: url, status: 'refused' };
    if (event.kind === 0 || event.kind === 3) {
      const current = relay.events.find(stored => stored.kind === event.kind && stored.pubkey === event.pubkey);
      if (current && current.id !== event.id && !newer(event, current)) return { relay: url, status: 'refused' };
      relay.events = relay.events.filter(stored => stored.kind !== event.kind || stored.pubkey !== event.pubkey);
    }
    if (!relay.events.some(stored => stored.id === event.id)) relay.events.push(structuredClone(event));
    return { relay: url, status: 'accepted' };
  };
}

// `prepare` runs on the fresh store before the account schema is created or migrated.
export function setup(t, network = new Network(), prepare = () => {}) {
  const { db, directory } = stateFixture(t);
  prepare(db);
  initAccount(db);
  const time = { now: T };
  const keyLoads = { count: 0 };
  const signer = constrainedSigner(() => {
    keyLoads.count++;
    return Buffer.from(secret);
  }, { author, wallClock: () => time.now });
  const options = (changes = {}) => ({ relays: network.urls, read: network.read, send: network.send,
    author, clock: () => time.now, ...changes });
  const run = (args, changes, on = db) => account(on, args, signer, options(changes));
  const rows = (table = 'account_events') => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const stored = id => JSON.parse(db.prepare('SELECT event FROM account_events WHERE id = ?').get(id).event);
  return { db, directory, network, time, keyLoads, signer, options, run, rows, stored };
}

// A notice and the Claude review approving its exact bytes; `changes` alters the review.
export function noticeFile(directory, text, name = 'notice.txt', changes = {}) {
  const path = join(directory, name);
  writeFileSync(path, text);
  return [path, reviewFile(directory, sha256(Buffer.from(text)), `${name}.review.json`, changes)];
}

export function reviewFile(directory, digest, name = 'review.json', changes = {}) {
  const path = join(directory, name);
  writeFileSync(path, JSON.stringify({ reviewer: 'claude', verdict: 'approved', notice_sha256: digest,
    evidence: 'fixture review', ...changes }));
  return path;
}
