import { constants, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { APP, eventDigest, validEvent } from './event.mjs';

function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) yield* strings(nested);
  }
}

function keyBytes(text) {
  if (/^[a-f0-9]{64}$/i.test(text)) return Buffer.from(text, 'hex');
  if (!text.startsWith('nsec1')) return;
  const decoded = bech32.decode(text, 90);
  if (decoded.prefix === 'nsec') return Buffer.from(bech32.fromWords(decoded.words));
}

function keyForApp() {
  const path = join(homedir(), '.local/state/crew/secrets/lkjstr-nostr.json');
  const bytes = Buffer.alloc(4097);
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) {
      throw new Error();
    }
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length);
      if (!count) break;
      length += count;
    }
    if (length === bytes.length) throw new Error();
    for (const text of strings(JSON.parse(bytes.toString('utf8', 0, length)))) {
      let key;
      try {
        key = keyBytes(text);
        if (key?.length === 32 && Buffer.from(schnorr.getPublicKey(key)).toString('hex') === APP) return key;
      } catch {
        // Ignore unrelated fields in the private fixture.
      }
      key?.fill(0);
    }
  } catch {
    // File, parse and cryptographic errors can contain secret input.
  } finally {
    bytes.fill(0);
    if (fd !== undefined) closeSync(fd);
  }
  throw new Error('Private signer could not load the expected app key');
}

// Kinds the app account signs: profile metadata (0), notes (1) and its contact list (3).
const SIGNED_KINDS = new Set([0, 1, 3]);

function signAppEvent({ kind, tags, content }, now) {
  if (!SIGNED_KINDS.has(kind)) throw new Error('Private signer refuses this event kind');
  const secret = keyForApp();
  try {
    const event = { pubkey: APP, kind, created_at: now, tags, content };
    const digest = eventDigest(event);
    event.id = digest.toString('hex');
    event.sig = Buffer.from(schnorr.sign(digest, secret)).toString('hex');
    if (!validEvent(event)) throw new Error();
    return event;
  } catch {
    throw new Error('Private signer could not sign the approved event');
  } finally {
    secret.fill(0);
  }
}

// Called only by an explicit publish command for an approved kind-1 draft.
export function signAnnouncement(content, revision, now) {
  return signAppEvent({ kind: 1, tags: [['r', `https://github.com/lkjsxc/lava89/commit/${revision}`]], content }, now);
}

// Called only by an explicit `account` command for an owner-approved profile, follow or notice.
export const signAccountEvent = (template, now) => signAppEvent(template, now);
