import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sha256, transaction } from '../nostr-enqueue.mjs';
import { validEvent } from './event.mjs';

// A revision counts as the newest only when at least this many relays answered completely and agree on it; fewer
// cannot show that a newer revision is unknown, and editing an older one would drop later changes. The same
// quorum settles a notice (exact copies) or an edit (served as the newest).
export const QUORUM = 3;

export const json = value => JSON.stringify(value);

// A refusal before anything new was sent; the CLI prints its reason and exits 1.
export class Refusal extends Error {}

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
      CREATE TABLE IF NOT EXISTS account_receipts (
        id INTEGER PRIMARY KEY, event TEXT NOT NULL REFERENCES account_events, attempt INTEGER REFERENCES
        account_attempts, phase TEXT NOT NULL, observed_at INTEGER NOT NULL, exact TEXT NOT NULL, latest TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS account_receipts_event ON account_receipts (event, id);
      CREATE TABLE IF NOT EXISTS account_revisions (
        kind INTEGER PRIMARY KEY, id TEXT NOT NULL, created_at INTEGER NOT NULL, event TEXT NOT NULL,
        source TEXT NOT NULL, recorded_at INTEGER NOT NULL
      ) STRICT;
      DROP TABLE IF EXISTS account_locks;
      CREATE TABLE IF NOT EXISTS account_owners (
        scope TEXT PRIMARY KEY, owner TEXT NOT NULL, generation INTEGER NOT NULL, acquired_at INTEGER NOT NULL
      ) STRICT;
    `);
    if (migrate) migrateV1(db);
  });
}

// The first schema kept one mutable row per request. Each signed event keeps its exact bytes, base and delivery
// time; its receipts become one migrated attempt, and the newest possibly sent edit of each kind becomes the
// local high-water revision. That schema overwrote delivered_at with NULL after a failed readback, so an exact
// preflight or readback echo it kept is delivery evidence too (its signing time stands in for the echo time),
// and a row with any sign of a send is never voided as unsent.
function migrateV1(db) {
  const rows = db.prepare('SELECT * FROM account_events_v1 ORDER BY signed_at, id').all();
  const insert = db.prepare(`INSERT INTO account_events (id, kind, intent, base, event, signed_at, delivered_at,
    resolved_at, resolution) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const attempt = db.prepare(`INSERT INTO account_attempts (event, owner, started_at, sent_at, status, preflight,
    acknowledgments, readbacks) VALUES (?, 'migrated-v1', ?, ?, ?, ?, ?, ?)`);
  const echoed = text => text !== null && JSON.parse(text).some(outcome => outcome?.exact === true);
  for (const row of rows) {
    const event = JSON.parse(row.event);
    if (!validEvent(event) || event.id !== row.id) throw new Error('A stored account event failed verification');
    const delivered = row.delivered_at ?? (echoed(row.preflight) || echoed(row.readbacks) ? row.signed_at : null);
    const sent = delivered !== null || row.acknowledgments !== null ||
      ['sending', 'unconfirmed', 'delivered'].includes(row.status);
    const voided = row.status === 'stale' && !sent;
    insert.run(row.id, row.kind, intentOf(event, row.base), row.base, row.event, row.signed_at, delivered,
      voided ? row.signed_at : null, voided ? 'voided' : null);
    attempt.run(row.id, row.signed_at, sent ? row.signed_at : null, row.status, row.preflight, row.acknowledgments,
      row.readbacks);
    if (row.kind !== 1 && sent) raise(db, event, 'migrated-v1', row.signed_at);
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

// The first exact echo of a stored event is its delivery time; nothing later clears it.
export const delivered = (db, id, now) =>
  db.prepare('UPDATE account_events SET delivered_at = coalesce(delivered_at, ?) WHERE id = ?').run(now, id);

// One writer per account and kind for the whole command, including every send and socket teardown: it holds an
// exclusive SQLite lock on a per-scope lock file beside the store. The OS keeps that lock while the process lives,
// even suspended, and drops it when the process dies, so nobody takes over while an earlier owner could still
// send. Each owner also takes a new generation that every write checks inside its own transaction. Lock files are
// never deleted: a new file would admit a second owner.
export class Lock {
  constructor(db, scope, clock) {
    this.db = db;
    this.scope = scope;
    this.clock = clock;
    this.owner = `${process.pid}:${randomUUID()}`;
    const directory = join(dirname(db.location()), 'account-locks');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = new DatabaseSync(join(directory, `${sha256(scope)}.lock`), { timeout: 0 });
    try {
      this.file.exec('BEGIN EXCLUSIVE');
    } catch (error) {
      this.file.close();
      // SQLITE_BUSY: another live process, or another connection here, holds it.
      if (error.errcode !== 5) throw error;
      throw new Refusal('Another account operation holds this account and kind; rerun after it finishes');
    }
    try {
      this.generation = transaction(db, () => {
        const row = db.prepare('SELECT generation FROM account_owners WHERE scope = ?').get(scope);
        const generation = (row?.generation ?? 0) + 1;
        db.prepare(`INSERT INTO account_owners VALUES (?, ?, ?, ?) ON CONFLICT (scope) DO UPDATE SET
          owner = excluded.owner, generation = excluded.generation, acquired_at = excluded.acquired_at`)
          .run(scope, this.owner, generation, clock());
        return generation;
      });
    } catch (error) {
      this.release();
      throw error;
    }
  }

  // The clock is read inside the write transaction, after the generation check.
  fenced(run) {
    return transaction(this.db, () => {
      const row = this.db.prepare('SELECT generation FROM account_owners WHERE scope = ?').get(this.scope);
      if (row?.generation !== this.generation) {
        throw new Error('This account operation lost its lock to a newer one; it sent nothing further');
      }
      return run(this.clock());
    });
  }

  release() {
    if (!this.file.isOpen) return;
    try {
      this.file.exec('ROLLBACK');
    } finally {
      this.file.close();
    }
  }
}
