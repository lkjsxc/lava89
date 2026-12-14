import { isHex, smallFile, unixNow } from '../nostr-enqueue.mjs';
import { APP, RELAYS, eventFields, sameEvent, validEvent } from './event.mjs';
import { readRelay, sendRelay } from './relay.mjs';

// A replaceable edit needs a base that most configured relays answered for; fewer answers cannot show
// that the newest revision is known, and editing an older one would drop later changes.
const QUORUM = 3;

export function initAccount(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_events (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, kind INTEGER NOT NULL, base TEXT,
      event TEXT NOT NULL, signed_at INTEGER NOT NULL, status TEXT NOT NULL,
      preflight TEXT, acknowledgments TEXT, readbacks TEXT, delivered_at INTEGER
    ) STRICT;
  `);
}

// NIP-01: the newest replaceable event wins; equal timestamps keep the lowest ID.
const newer = (left, right) => !right || left.created_at > right.created_at ||
  (left.created_at === right.created_at && left.id < right.id);

export async function latest(kind, { relays = RELAYS, read = readRelay, author = APP } = {}) {
  const answers = await Promise.all(relays.map(async relay => {
    let newest;
    const outcome = await read(relay, { authors: [author], kinds: [kind], limit: 5 }, event => {
      if (event?.pubkey === author && event.kind === kind && validEvent(event) && newer(event, newest)) {
        newest = eventFields(event);
      }
      return false;
    });
    return { ...outcome, id: newest?.id ?? null, created_at: newest?.created_at ?? null, event: newest };
  }));
  const complete = answers.filter(row => row.status === 'complete');
  const event = complete.reduce((best, row) => (row.event && newer(row.event, best) ? row.event : best), undefined);
  return { kind, event: event ?? null, complete: complete.length,
    relays: answers.map(({ event: _, ...row }) => row) };
}

function verifiedBase(found) {
  if (found.complete < QUORUM) throw new Error(`Only ${found.complete} relays answered completely; need ${QUORUM}`);
  return found.event;
}

function profileContent(base, field, value) {
  if (!base) throw new Error('No profile found to edit; refusing to replace it with a single field');
  const metadata = JSON.parse(base.content);
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Current profile content is not a JSON object');
  }
  if (metadata[field] === value) return null;
  // Assignment keeps every other field and its order exactly; tags carry over unchanged.
  return { kind: 0, tags: base.tags, content: JSON.stringify({ ...metadata, [field]: value }) };
}

function followContent(base, pubkey) {
  const tags = base?.tags ?? [];
  if (tags.some(tag => tag[0] === 'p' && tag[1] === pubkey)) return null;
  // Existing follows, their relay hints and petnames, other tags and the content stay as they are.
  return { kind: 3, tags: [...tags, ['p', pubkey]], content: base?.content ?? '' };
}

function noticeContent(path) {
  const text = smallFile(path, 4096).toString('utf8').trim();
  if (!text || /[\p{Cc}\p{Cf}]/u.test(text.replaceAll('\n', '')) || /nsec1[0-9a-z]+/i.test(text)) {
    throw new Error('Expected a reviewed UTF-8 notice without control characters or keys');
  }
  return { kind: 1, tags: [], content: text };
}

function readback(relays, event, read) {
  return Promise.all(relays.map(async relay => {
    let exact = false;
    const outcome = await read(relay, { ids: [event.id], limit: 2 }, received => (exact = sameEvent(event, received)));
    return { ...outcome, exact };
  }));
}

const json = value => JSON.stringify(value);

// One request signs at most once: a later run with the same request retries the stored signed event while
// its base is still the newest revision. `current` rereads that base just before any relay sees the event.
async function deliver(db, request, kind, base, template, sign, current, { relays, read, send, clock, author }) {
  let row = db.prepare(`SELECT * FROM account_events WHERE request = ? AND status != 'stale'
    ORDER BY signed_at DESC LIMIT 1`).get(request);
  if (row?.status === 'delivered') return { id: row.id, status: 'delivered' };
  if (row && kind !== 1 && row.base !== (base?.id ?? null) && row.id !== base?.id) {
    db.prepare("UPDATE account_events SET status = 'stale' WHERE id = ?").run(row.id);
    row = undefined;
  }
  if (!row) {
    if (!template) return { id: base.id, status: 'unchanged' };
    const now = Math.max(clock(), (base?.created_at ?? 0) + 1);
    const event = sign(template, now);
    if (!validEvent(event) || event.pubkey !== author || event.kind !== kind) {
      throw new Error('Signed account event failed verification');
    }
    db.prepare(`INSERT INTO account_events (id, request, kind, base, event, signed_at, status)
      VALUES (?, ?, ?, ?, ?, ?, 'signed')`).run(event.id, request, kind, base?.id ?? null, json(event), now);
    row = db.prepare('SELECT * FROM account_events WHERE id = ?').get(event.id);
  }
  const event = JSON.parse(row.event);
  if (kind !== 1) {
    const now = await current();
    if ((now?.id ?? null) !== row.base && now?.id !== event.id) {
      db.prepare("UPDATE account_events SET status = 'stale' WHERE id = ?").run(event.id);
      throw new Error('A newer revision appeared after signing; nothing was sent, rerun to edit it');
    }
  }
  const before = await readback(relays, event, read);
  db.prepare('UPDATE account_events SET preflight = ? WHERE id = ?').run(json(before), event.id);
  if (!before.some(outcome => outcome.exact)) {
    db.prepare("UPDATE account_events SET status = 'sending' WHERE id = ?").run(event.id);
    const acknowledgments = await Promise.all(relays.map(relay => send(relay, event)));
    db.prepare('UPDATE account_events SET acknowledgments = ? WHERE id = ?').run(json(acknowledgments), event.id);
  }
  const after = await readback(relays, event, read);
  const status = after.some(outcome => outcome.exact) ? 'delivered' : 'unconfirmed';
  db.prepare(`UPDATE account_events SET readbacks = ?, status = ?,
    delivered_at = CASE WHEN ? = 'delivered' THEN ? END WHERE id = ?`).run(json(after), status, status, clock(), event.id);
  return { id: event.id, status, base: row.base,
    readbacks: after.map(outcome => ({ relay: outcome.relay, status: outcome.status, exact: outcome.exact })) };
}

export async function account(db, [action, ...args], sign, {
  relays = RELAYS, read = readRelay, send = sendRelay, clock = unixNow, author = APP,
} = {}) {
  const io = { relays, read, send, clock, author };
  if (action === 'notice' && args.length === 1) {
    const template = noticeContent(args[0]);
    return deliver(db, json(['notice', template.content]), 1, null, template, sign, null, io);
  }
  let kind;
  let edit;
  if (action === 'profile' && args.length === 2 && /^[a-z_][a-z0-9_]{0,31}$/.test(args[0]) && args[1].length <= 512) {
    kind = 0;
    edit = base => profileContent(base, args[0], args[1]);
  } else if (action === 'follow' && args.length === 1 && isHex(args[0], 64)) {
    kind = 3;
    edit = base => followContent(base, args[0]);
  } else {
    throw new Error('Use account show, account profile FIELD VALUE, account follow HEX or account notice FILE');
  }
  const request = json([action, ...args]);
  const found = await latest(kind, io);
  const base = verifiedBase(found);
  const current = async () => verifiedBase(await latest(kind, io));
  const result = await deliver(db, request, kind, base, edit(base), sign, current, io);
  if (result.status === 'delivered' || result.status === 'unchanged') {
    // Fresh readback of the newest revision: the edit is done only when relays now serve it as the latest.
    const check = await latest(kind, io);
    result.latest = { id: check.event?.id ?? null, complete: check.complete, relays: check.relays };
    if (result.status === 'delivered' && check.event?.id !== result.id) result.status = 'superseded';
  }
  return result;
}

export async function show({ relays = RELAYS, read = readRelay } = {}) {
  const [profile, follows] = await Promise.all([latest(0, { relays, read }), latest(3, { relays, read })]);
  return { profile, follows };
}
