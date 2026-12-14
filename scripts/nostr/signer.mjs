import { timingSafeEqual } from 'node:crypto';
import { constants, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { isHex, sha256, unixNow, utf8 } from '../nostr-enqueue.mjs';
import { APP, eventDigest, validEvent } from './event.mjs';
import { checkWireSize } from './relay.mjs';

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

// Text that looks like a private key in any supported encoding: bech32 `nsec`/`ncryptsec`, or a raw 64-digit hex
// string. Public text names events and keys with NIP-19 `note`, `nevent` or `npub` instead, so a bare 64-digit hex
// run is refused even when it is only an event ID.
export const hasKeyMaterial = text => /n(?:crypt)?sec1[0-9a-z]+/i.test(text) ||
  /(?:^|[^0-9a-f])[0-9a-f]{64}(?![0-9a-f])/i.test(text);

// Public account text: well-formed UTF-8 within its byte limit, line breaks as the only control characters and
// nothing key-like.
export const publicText = (text, limit) => typeof text === 'string' && text.isWellFormed() &&
  Buffer.byteLength(text) <= limit && !/[\p{Cc}\p{Cf}]/u.test(text.replaceAll('\n', '')) && !hasKeyMaterial(text);

export const PROFILE_FIELD = /^[a-z_][a-z0-9_]{0,31}$/;

// The next kind-0 content: one field set, every other field and its order and the tags kept. Null when the field
// already holds the value.
export function profileEdit(base, field, value) {
  if (!PROFILE_FIELD.test(field ?? '') || !publicText(value, 1024)) {
    throw new Error('Expected a lowercase profile field and a value of at most 1 KiB without control characters or keys');
  }
  if (!base) throw new Error('No profile found to edit; refusing to replace it with a single field');
  let metadata;
  try {
    metadata = JSON.parse(base.content);
  } catch {
    // Reported below.
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Current profile content is not a JSON object');
  }
  if (metadata[field] === value) return null;
  return { kind: 0, tags: base.tags, content: JSON.stringify({ ...metadata, [field]: value }) };
}

// The next kind-3 list: one `p` tag appended after every existing tag, content kept. A new list needs `newList`.
export function followEdit(base, pubkey, newList = false) {
  if (!isHex(pubkey, 64)) throw new Error('Expected a lowercase hex public key');
  if (!base && !newList) {
    throw new Error('No contact list found; rerun with --new-list only after confirming the account never had one');
  }
  if (base && newList) throw new Error('A contact list exists; edit it without --new-list');
  const tags = base?.tags ?? [];
  if (tags.some(tag => tag[0] === 'p' && tag[1] === pubkey)) return null;
  return { kind: 3, tags: [...tags, ['p', pubkey]], content: base?.content ?? '' };
}

// The reviewed notice: the file bytes must match the digest the reviewer approved. One final line break is
// dropped; any other surrounding whitespace is refused rather than trimmed away from the reviewed text.
export function noticeEdit(bytes, digest) {
  if (!isHex(digest, 64) || sha256(bytes) !== digest) throw new Error('The notice does not match its reviewed SHA-256');
  let text;
  try {
    text = utf8(bytes);
  } catch {
    throw new Error('Expected a reviewed UTF-8 notice without control characters or keys');
  }
  const content = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (!content || content !== content.trim() || !publicText(content, 4096)) {
    throw new Error('Expected a reviewed UTF-8 notice without control characters or keys');
  }
  return { kind: 1, tags: [], content };
}

const TIMESTAMP_SKEW = 600;

function verifiedBase(base, kind, author) {
  if (base !== null && (!validEvent(base) || base.pubkey !== author || base.kind !== kind)) {
    throw new Error('Private signer refuses an edit whose base is not a verified event of this account');
  }
}

function checkTime(now, base, wallClock) {
  if (!Number.isSafeInteger(now) || Math.abs(now - wallClock()) > TIMESTAMP_SKEW || now <= (base?.created_at ?? -1)) {
    throw new Error('Private signer refuses a timestamp outside ten minutes of now or not after its base');
  }
}

// The trusted boundary for the app account. Each entry point builds its event from a verified base and checked
// operator input, so a caller cannot choose kinds, tags, content or timestamps outside its operation.
// `loadKey` returns a fresh 32-byte secret that is zeroed after each signature.
export function constrainedSigner(loadKey, { author = APP, wallClock = unixNow } = {}) {
  function sign({ kind, tags, content }, now) {
    checkWireSize({ pubkey: author, created_at: now, kind, tags, content });
    const secret = loadKey();
    try {
      const event = { pubkey: author, kind, created_at: now, tags, content };
      if (Buffer.from(schnorr.getPublicKey(secret)).toString('hex') !== author) throw new Error();
      // A contact list never names the signing key itself as a public key.
      if (tags.some(tag => tag[0] === 'p' && isHex(tag[1], 64) &&
          timingSafeEqual(Buffer.from(tag[1], 'hex'), secret))) throw new Error();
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
  const change = template => {
    if (!template) throw new Error('Private signer refuses an edit that changes nothing');
    return template;
  };
  return {
    // Called only by an explicit publish command for an approved kind-1 release draft.
    announcement(content, revision, now) {
      if (!isHex(revision, 40) || typeof content !== 'string' || !content || !Number.isSafeInteger(now)) {
        throw new Error('Private signer refuses an announcement without an approved release revision');
      }
      return sign({ kind: 1, tags: [['r', `https://github.com/lkjsxc/lava89/commit/${revision}`]], content }, now);
    },
    profile({ base, field, value, now }) {
      verifiedBase(base, 0, author);
      const template = change(profileEdit(base, field, value));
      checkTime(now, base, wallClock);
      return sign(template, now);
    },
    follow({ base, pubkey, newList = false, now }) {
      verifiedBase(base, 3, author);
      const template = change(followEdit(base, pubkey, newList));
      checkTime(now, base, wallClock);
      return sign(template, now);
    },
    notice({ bytes, digest, now }) {
      const template = noticeEdit(bytes, digest);
      checkTime(now, null, wallClock);
      return sign(template, now);
    },
  };
}

const app = constrainedSigner(keyForApp);

export const signAnnouncement = app.announcement;

// Called only by an explicit `account` command for an owner-approved profile field, follow or reviewed notice.
export const accountSigner = { profile: app.profile, follow: app.follow, notice: app.notice };
