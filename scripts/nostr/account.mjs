import { sha256, unixNow } from '../nostr-enqueue.mjs';
import { approvedNotice } from './approval.mjs';
import { APP, RELAYS, validEvent } from './event.mjs';
import { checkWireSize, readRelay, sendRelay } from './relay.mjs';
import { followEdit, profileEdit, relaysEdit } from './signer.mjs';
import { Lock, QUORUM, Refusal, json, known, newer } from './account-store.mjs';
import { attempt, boundary, latest, observe, recover, summary } from './account-send.mjs';

export { Refusal, initAccount, newer } from './account-store.mjs';
export { latest } from './account-send.mjs';

// The base an edit may start from: the newest revision any relay showed, agreed by a quorum of complete answers,
// and never older than the local high-water revision. Absence of a contact list needs `newList` and a complete
// empty answer from every configured relay; a profile is never created from nothing.
function settledBase(db, kind, found, { relays, newList }) {
  const local = known(db, kind);
  if (local && newer(local, found.event)) {
    throw new Refusal(`Relays serve an older revision than ${local.id}, which this store already verified or sent; ` +
      'refusing to edit over it');
  }
  if (found.agree < QUORUM) {
    throw new Refusal(`Only ${found.agree} relays answered completely with the newest revision ` +
      `${found.event?.id ?? '(none)'}; need ${QUORUM}`);
  }
  // A list this store ever sent or saw is its high-water revision, refused above.
  if (!found.event && newList && found.complete < relays.length) {
    throw new Refusal('A new list needs a complete empty answer from every configured relay');
  }
  return found.event;
}

// Several signed copies of one notice text exist only in a store migrated from the first schema, which allowed
// concurrent copies. The copy with any sign of a send (delivery, or a recorded send) is the notice; with none, the
// earliest signed copy. More than one possibly public copy is refused rather than sending yet another note.
function canonicalNotice(db, intent) {
  const rows = db.prepare(`SELECT e.*, (delivered_at IS NOT NULL OR EXISTS (SELECT 1 FROM account_attempts a
    WHERE a.event = e.id AND a.sent_at IS NOT NULL)) AS possibly_sent FROM account_events e WHERE intent = ?
    ORDER BY signed_at, id`).all(intent);
  const sent = rows.filter(row => row.possibly_sent);
  if (sent.length > 1) {
    throw new Refusal(`Several signed copies of this notice may already be public (${sent.map(row => row.id)
      .join(', ')}); nothing was sent, settle them by hand`);
  }
  return sent[0] ?? rows[0];
}

async function notice(ctx, [file, review]) {
  const { db, signer, clock, author } = ctx;
  const template = approvedNotice(file, review);
  checkWireSize({ pubkey: author, created_at: clock(), ...template });
  const intent = `notice:${sha256(template.content)}`;
  const lock = new Lock(db, `${author}:1`, clock);
  try {
    let row = canonicalNotice(db, intent);
    if (!row) {
      const event = signer.notice({ file, review, now: clock() });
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
    // Every read raises the high-water mark to the newest revision it showed, even on one relay, before anything
    // acts on it: a newer revision the first read saw still refuses the edit when the second read no longer does.
    let found = await observe(ctx, lock, kind, { phase: 'recovery' });
    const blocked = await recover(ctx, lock, kind, found);
    if (blocked) return blocked;
    found = await observe(ctx, lock, kind, { phase: 'base' });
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
  // A first list is safe to make: `settledBase` then wants a complete empty answer from every relay.
  if (action === 'relays' && args.length === 0) {
    return edit(ctx, 10002, relaysEdit, (base, now) => signer.relays({ base, now }), true);
  }
  throw new Error('Use account show, account profile FIELD VALUE, account follow HEX [--new-list], account relays ' +
    'or account notice FILE REVIEW');
}

export async function show({ relays = RELAYS, read = readRelay } = {}) {
  const [profile, follows, relayList] = await Promise.all([0, 3, 10002].map(kind => latest(kind, { relays, read })));
  return { profile, follows, relayList };
}
