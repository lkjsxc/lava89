import { timingSafeEqual } from 'node:crypto';
import { constants, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { isHex, unixNow } from '../nostr-enqueue.mjs';
import { approvedNotice, publicText, stagedAnnouncement } from './approval.mjs';
import { APP, RELAYS, eventDigest, validEvent } from './event.mjs';
import { checkWireSize } from './relay.mjs';

export { hasKeyMaterial, noticeEdit, publicText } from './approval.mjs';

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

// The next kind-10002 list (NIP-65): the relays this account posts to and reads, and nothing a caller names. Other
// tags and the content stay. Null when the list already says so.
export function relaysEdit(base) {
  const tags = base?.tags ?? [];
  const next = [...RELAYS.map(url => ['r', url]), ...tags.filter(tag => tag[0] !== 'r')];
  if (base && JSON.stringify(tags) === JSON.stringify(next)) return null;
  return { kind: 10002, tags: next, content: base?.content ?? '' };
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
// operator input or approved record, so a caller cannot choose kinds, tags, content or timestamps outside its
// operation.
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
    // Called only by an explicit publish command, inside its claim transaction, with the store and the release
    // revision; the signer reads and checks the staged approval itself. A caller cannot hand it a record.
    announcement(db, revision, now) {
      const template = stagedAnnouncement(db, revision);
      checkTime(now, null, wallClock);
      return sign(template, now);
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
    relays({ base, now }) {
      verifiedBase(base, 10002, author);
      const template = change(relaysEdit(base));
      checkTime(now, base, wallClock);
      return sign(template, now);
    },
    // The signer reads the notice and its review itself; a caller cannot hand it bytes or a digest.
    notice({ file, review, now }) {
      const template = approvedNotice(file, review);
      checkTime(now, null, wallClock);
      return sign(template, now);
    },
  };
}

const app = constrainedSigner(keyForApp);

export const signAnnouncement = app.announcement;

// Called only by an explicit `account` command for an owner-approved profile field, follow, relay list or reviewed notice.
export const accountSigner = { profile: app.profile, follow: app.follow, relays: app.relays, notice: app.notice };
