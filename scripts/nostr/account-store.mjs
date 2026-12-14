import { randomUUID } from 'node:crypto';
import { sha256, transaction } from '../nostr-enqueue.mjs';
import { validEvent } from './event.mjs';

// A revision counts as the newest only when at least this many relays answered completely and agree on it; fewer
// cannot show that a newer revision is unknown, and editing an older one would drop later changes. The same
// quorum settles a notice (exact copies) or an edit (served as the newest).
export const QUORUM = 3;
// An owner holds its account/kind lock this long after its last fenced step.
const LEASE = 120;

export const json = value => JSON.stringify(value);

export function initAccount(db) {
  transaction(db, () => {
    const columns = db.prepare("SELECT name FROM pragma_table_info('account_events')").all().map(row => row.name);
    const migrate = columns.includes('request');
    if (migrate) db.exec('ALTER TABLE account_events RENAME TO account_events_v1');
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_events (
        id TEXT PRIMARY KEY, kind INTEGER NOT NULL, intent TEXT NOT NULL, base TEXT,
        event TEXT NOT NULL, signed_at INTEGER NOT NULL,
        delivered_at INTEGER, converged_at INTEGER, resolved_at INTEGER, resolution TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS account_events_intent ON account_events (intent, signed_at);
      CREATE TABLE IF NOT EXISTS account_attempts (
        id INTEGER PRIMARY KEY, event TEXT NOT NULL REFERENCES account_events,
        owner TEXT NOT NULL, started_at INTEGER NOT NULL, sent_at INTEGER, status TEXT NOT NULL,
        preflight TEXT, acknowledgments TEXT, readbacks TEXT, latest TEXT, finished_at INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS account_attempts_event ON account_attempts (event, id);
      CREATE TABLE IF NOT EXISTS account_revisions (
        kind INTEGER PRIMARY KEY, id TEXT NOT NULL, created_at INTEGER NOT NULL, event TEXT NOT NULL,
        source TEXT NOT NULL, recorded_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS account_locks (
        scope TEXT PRIMARY KEY, owner TEXT NOT NULL, generation INTEGER NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;
    `);
    if (migrate) migrateV1(db);
  });
}

// The first schema kept one mutable row per request. Each signed event keeps its exact bytes, base and delivery
// time; its receipts become one migrated attempt, and the newest possibly sent edit of each kind becomes the
// local high-water revision.
function migrateV1(db) {
  const rows = db.prepare('SELECT * FROM account_events_v1 ORDER BY signed_at, id').all();
  const insert = db.prepare(`INSERT INTO account_events (id, kind, intent, base, event, signed_at, delivered_at,
    resolved_at, resolution) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const attempt = db.prepare(`INSERT INTO account_attempts (event, owner, started_at, sent_at, status, preflight,
    acknowledgments, readbacks) VALUES (?, 'migrated-v1', ?, ?, ?, ?, ?, ?)`);
  for (const row of rows) {
    const event = JSON.parse(row.event);
    if (!validEvent(event) || event.id !== row.id) throw new Error('A stored account event failed verification');
    const voided = row.status === 'stale';
    insert.run(row.id, row.kind, intentOf(event, row.base), row.base, row.event, row.signed_at, row.delivered_at,
      voided ? row.signed_at : null, voided ? 'voided' : null);
    const sent = row.acknowledgments !== null || ['sending', 'unconfirmed', 'delivered'].includes(row.status);
    attempt.run(row.id, row.signed_at, sent ? row.signed_at : null, row.status, row.preflight, row.acknowledgments,
      row.readbacks);
    if (row.kind !== 1 && (sent || row.delivered_at !== null)) raise(db, event, 'migrated-v1', row.signed_at);
  }
  db.exec('DROP TABLE account_events_v1');
}

// NIP-01: the newest replaceable event wins; equal timestamps keep the lowest ID.
export const newer = (left, right) => Boolean(left) && (!right || left.created_at > right.created_at ||
  (left.created_at === right.created_at && left.id < right.id));

// A notice is one immutable intent: its exact text. An edit is bound to the revision it was made from and its exact
// result, so the same command over a later revision is a new edit.
export function intentOf(event, base) {
  if (event.kind === 1) return `notice:${sha256(event.content)}`;
  return `edit:${event.kind}:${base ?? 'none'}:${sha256(json([event.tags, event.content]))}`;
}

export function known(db, kind) {
  const row = db.prepare('SELECT event FROM account_revisions WHERE kind = ?').get(kind);
  return row ? JSON.parse(row.event) : null;
}

// The local high-water revision only moves forward: the newest revision this store observed from any relay or
// began to send itself.
export function raise(db, event, source, now) {
  if (!newer(event, known(db, event.kind))) return;
  db.prepare(`INSERT INTO account_revisions VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kind) DO UPDATE SET
    id = excluded.id, created_at = excluded.created_at, event = excluded.event, source = excluded.source,
    recorded_at = excluded.recorded_at`).run(event.kind, event.id, event.created_at, json(event), source, now);
}

// One owner per account/kind (per notice text for kind 1) at a time. Every later write by that owner runs in a
// transaction that first checks its generation and lease, so an owner that stalled past its lease and was
// replaced cannot write or send anything more.
export class Lock {
  constructor(db, scope, clock) {
    this.db = db;
    this.scope = scope;
    this.clock = clock;
    this.owner = `${process.pid}:${randomUUID()}`;
    const now = clock();
    this.generation = transaction(db, () => {
      const row = db.prepare('SELECT generation, expires_at FROM account_locks WHERE scope = ?').get(scope);
      if (row && row.expires_at > now) {
        throw new Error('Another account operation holds this account and kind; rerun after it finishes');
      }
      const generation = (row?.generation ?? 0) + 1;
      db.prepare(`INSERT INTO account_locks VALUES (?, ?, ?, ?) ON CONFLICT (scope) DO UPDATE SET
        owner = excluded.owner, generation = excluded.generation, expires_at = excluded.expires_at`)
        .run(scope, this.owner, generation, now + LEASE);
      return generation;
    });
  }

  fenced(run) {
    const now = this.clock();
    return transaction(this.db, () => {
      const row = this.db.prepare('SELECT generation, expires_at FROM account_locks WHERE scope = ?').get(this.scope);
      if (row?.generation !== this.generation || row.expires_at <= now) {
        throw new Error('This account operation lost its lock to a newer one; it sent nothing further');
      }
      this.db.prepare('UPDATE account_locks SET expires_at = ? WHERE scope = ?').run(now + LEASE, this.scope);
      return run(now);
    });
  }

  release() {
    // Expire rather than delete, so the generation keeps counting and a stale owner can never match it again.
    try {
      this.db.prepare('UPDATE account_locks SET expires_at = 0 WHERE scope = ? AND generation = ?')
        .run(this.scope, this.generation);
    } catch {
      // A failed release only delays the next owner until the lease ends.
    }
  }
}
