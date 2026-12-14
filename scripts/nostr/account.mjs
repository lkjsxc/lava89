import { realpathSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { sha256, smallFile, unixNow } from '../nostr-enqueue.mjs';
import { APP, RELAYS, validEvent } from './event.mjs';
import { checkWireSize, readRelay, sendRelay } from './relay.mjs';
import { followEdit, noticeEdit, profileEdit } from './signer.mjs';
import { Lock, QUORUM, json, known, newer, raise } from './account-store.mjs';
import { attempt, boundary, latest, recover, summary } from './account-send.mjs';

export { initAccount, newer } from './account-store.mjs';
export { latest } from './account-send.mjs';

// The base an edit may start from: the newest revision any relay showed, agreed by a quorum of complete answers,
// and never older than the local high-water revision. Absence of a contact list needs `newList` and a complete
// empty answer from every configured relay; a profile is never created from nothing.
function settledBase(db, kind, found, { relays, newList }) {
  const local = known(db, kind);
  if (local && newer(local, found.event)) {
    throw new Error(`Relays serve an older revision than ${local.id}, which this store already verified or sent; ` +
      'refusing to edit over it');
  }
  if (found.agree < QUORUM) {
    throw new Error(`Only ${found.agree} relays answered completely with the newest revision ` +
      `${found.event?.id ?? '(none)'}; need ${QUORUM}`);
  }
  // A list this store ever sent or saw is its high-water revision, refused above.
  if (!found.event && newList && found.complete < relays.length) {
    throw new Error('A new contact list needs a complete empty answer from every configured relay');
  }
  return found.event;
}

const NOT_PUBLIC = new Set(['secrets', '.ssh', '.gnupg']);

// A notice comes from a reviewed, non-secret artifact: never from a secrets, SSH or GnuPG directory (also after
// resolving the directory's links), never through a final symlink, at most 4 KiB.
function noticeBytes(path) {
  const resolved = join(realpathSync(dirname(path)), basename(path));
  if ([...path.split(sep), ...resolved.split(sep)].some(part => NOT_PUBLIC.has(part))) {
    throw new Error('A notice must come from a reviewed public artifact, not a secrets directory');
  }
  return smallFile(resolved, 4096);
}

async function notice(ctx, [path, digest]) {
  const { db, signer, clock, author } = ctx;
  const bytes = noticeBytes(path);
  const template = noticeEdit(bytes, digest);
  checkWireSize({ pubkey: author, created_at: clock(), ...template });
  const intent = `notice:${sha256(template.content)}`;
  const lock = new Lock(db, `${author}:1:${intent}`, clock);
  try {
    let row = db.prepare('SELECT * FROM account_events WHERE intent = ? ORDER BY signed_at LIMIT 1').get(intent);
    if (!row) {
      const event = signer.notice({ bytes, digest, now: clock() });
      verifySigned(event, author, template);
      row = store(lock, db, event, intent, null);
    }
    return await attempt(ctx, lock, row, null);
  } finally {
    lock.release();
  }
}

function verifySigned(event, author, template) {
  if (!validEvent(event) || event.pubkey !== author || event.kind !== template.kind ||
      json(event.tags) !== json(template.tags) || event.content !== template.content) {
    throw new Error('Signed account event failed verification');
  }
  checkWireSize(event);
}

function store(lock, db, event, intent, base) {
  return lock.fenced(now => {
    // Signed edits of this kind that never reached any relay are void once a different edit replaces them.
    if (event.kind !== 1) {
      db.prepare(`UPDATE account_events SET resolved_at = ?, resolution = 'voided' WHERE kind = ? AND resolved_at IS NULL
        AND delivered_at IS NULL AND NOT EXISTS (SELECT 1 FROM account_attempts a WHERE a.event = account_events.id
        AND a.sent_at IS NOT NULL)`).run(now, event.kind);
    }
    db.prepare(`INSERT INTO account_events (id, kind, intent, base, event, signed_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(event.id, event.kind, intent, base, json(event), now);
    return db.prepare('SELECT * FROM account_events WHERE id = ?').get(event.id);
  });
}

async function edit(ctx, kind, template, signNew, newList) {
  const { db, relays, clock, author } = ctx;
  const lock = new Lock(db, `${author}:${kind}`, clock);
  try {
    let found = await latest(kind, ctx);
    const blocked = await recover(ctx, lock, kind, found);
    if (blocked) return blocked;
    found = await latest(kind, ctx);
    // Any newer revision seen, even on one relay, becomes the high-water mark before the base is judged.
    lock.fenced(now => found.event && raise(db, found.event, 'observed', now));
    const base = settledBase(db, kind, found, { relays, newList });
    // The desired state is judged against the current verified revision before any stored edit is reused.
    const next = template(base);
    if (!next) return { id: base.id, status: 'unchanged', base: base.id, latest: summary(found) };
    const now = Math.max(clock(), (base?.created_at ?? 0) + 1);
    checkWireSize({ pubkey: author, created_at: now, ...next });
    const intent = `edit:${kind}:${base?.id ?? 'none'}:${sha256(json([next.tags, next.content]))}`;
    let row = db.prepare(`SELECT * FROM account_events WHERE intent = ? AND resolved_at IS NULL
      ORDER BY signed_at DESC LIMIT 1`).get(intent);
    if (!row) {
      const event = signNew(base, now);
      verifySigned(event, author, next);
      row = store(lock, db, event, intent, base?.id ?? null);
    }
    return await attempt(ctx, lock, row, boundary(base, JSON.parse(row.event), relays));
  } finally {
    lock.release();
  }
}

export async function account(db, [action, ...args], signer, {
  relays = RELAYS, read = readRelay, send = sendRelay, clock = unixNow, author = APP,
} = {}) {
  const ctx = { db, relays, read, send, clock, author, signer };
  if (action === 'notice' && args.length === 2) return notice(ctx, args);
  if (action === 'profile' && args.length === 2) {
    const [field, value] = args;
    profileEdit({ content: '{}', tags: [] }, field, value);
    return edit(ctx, 0, base => profileEdit(base, field, value),
      (base, now) => signer.profile({ base, field, value, now }));
  }
  if (action === 'follow' && (args.length === 1 || (args.length === 2 && args[1] === '--new-list'))) {
    const [pubkey] = args;
    const newList = args.length === 2;
    followEdit(null, pubkey, true);
    return edit(ctx, 3, base => followEdit(base, pubkey, newList),
      (base, now) => signer.follow({ base, pubkey, newList, now }), newList);
  }
  throw new Error('Use account show, account profile FIELD VALUE, account follow HEX [--new-list] ' +
    'or account notice FILE SHA256');
}

export async function show({ relays = RELAYS, read = readRelay } = {}) {
  const [profile, follows] = await Promise.all([latest(0, { relays, read }), latest(3, { relays, read })]);
  return { profile, follows };
}
