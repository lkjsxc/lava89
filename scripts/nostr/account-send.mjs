import { APP, RELAYS, eventFields, sameEvent, validEvent } from './event.mjs';
import { readRelay } from './relay.mjs';
import { QUORUM, json, known, newer, raise } from './account-store.mjs';

// Every valid author-signed revision any relay returned counts as evidence, including answers that timed out,
// saturated or were refused afterwards: a newer revision seen once is never discarded. `agree` counts the relays
// that answered completely with that newest revision (or, when none was seen, with nothing).
export async function latest(kind, { relays = RELAYS, read = readRelay, author = APP } = {}) {
  let event = null;
  const answers = await Promise.all(relays.map(async relay => {
    let newest;
    const outcome = await read(relay, { authors: [author], kinds: [kind], limit: 5 }, received => {
      if (received?.pubkey === author && received.kind === kind && validEvent(received)) {
        const fields = eventFields(received);
        if (newer(fields, newest)) newest = fields;
        if (newer(fields, event)) event = fields;
      }
      return false;
    });
    return { relay, status: outcome.status, count: outcome.count, id: newest?.id ?? null,
      created_at: newest?.created_at ?? null };
  }));
  const complete = answers.filter(row => row.status === 'complete');
  return { kind, event, complete: complete.length,
    agree: complete.filter(row => row.id === (event?.id ?? null)).length, relays: answers };
}

export const summary = found => ({ id: found.event?.id ?? null, complete: found.complete, agree: found.agree,
  relays: found.relays });

function readback(relays, event, read) {
  return Promise.all(relays.map(async relay => {
    let exact = false;
    const outcome = await read(relay, { ids: [event.id], limit: 2 }, received => (exact = sameEvent(event, received)));
    return { relay, status: outcome.status, exact };
  }));
}

export class Stale extends Error {}

// The send boundary for an edit made from `base`: nothing newer than `base` (other than the event itself) may be
// visible, and a quorum must still agree on it. A newer revision voids or supersedes the event; too few answers
// only postpone the send.
export function boundary(base, event, relays) {
  return found => {
    if (found.event?.id === event.id) return;
    if (found.event && found.event.id !== (base?.id ?? null) && newer(found.event, base)) {
      throw new Stale('A newer revision appeared after signing; nothing more was sent, rerun to edit it');
    }
    if ((found.event?.id ?? null) !== (base?.id ?? null) || found.agree < QUORUM ||
        (!base && found.complete < relays.length)) {
      throw new Error(`Relays no longer agree on the base revision ${base?.id ?? '(none)'}; nothing was sent`);
    }
  };
}

// The stored event of an earlier send is redelivered as it is, once nothing newer than it is visible.
export const resend = event => found => {
  if (found.event && found.event.id !== event.id && newer(found.event, event)) {
    throw new Stale('A newer revision superseded this event; nothing more was sent');
  }
};

const exitStatus = (delivered, converged, superseded) =>
  converged ? 'converged' : superseded ? 'superseded' : delivered ? 'insufficient-quorum' : 'unconfirmed';

// One attempt for one stored signed event. Every attempt appends its own receipt row; an exact echo becomes the
// event's durable delivery time the moment it is read, and a later failed read never clears it. Convergence
// (a quorum of exact notice copies, or a quorum serving the edit as newest) is recorded separately.
export async function attempt(ctx, lock, row, check) {
  const { db, relays, read, send, author } = ctx;
  const event = JSON.parse(row.event);
  const id = lock.fenced(now => db.prepare(`INSERT INTO account_attempts (event, owner, started_at, status)
    VALUES (?, ?, ?, 'preflight')`).run(event.id, lock.owner, now).lastInsertRowid);
  const record = (field, value) => lock.fenced(now => {
    db.prepare(`UPDATE account_attempts SET ${field} = ? WHERE id = ? AND ${field} IS NULL`).run(json(value), id);
    if (Array.isArray(value) && value.some(outcome => outcome.exact)) {
      db.prepare('UPDATE account_events SET delivered_at = coalesce(delivered_at, ?) WHERE id = ?').run(now, event.id);
    }
  });
  const finish = (status, extra = {}) => lock.fenced(now => {
    db.prepare('UPDATE account_attempts SET status = ?, finished_at = ? WHERE id = ?').run(status, now, id);
    if (extra.latest) db.prepare('UPDATE account_attempts SET latest = ? WHERE id = ?').run(json(extra.latest), id);
    if (status === 'converged' || status === 'superseded' || status === 'voided') {
      db.prepare(`UPDATE account_events SET resolved_at = coalesce(resolved_at, ?), resolution = coalesce(resolution, ?),
        converged_at = CASE WHEN ? = 'converged' THEN coalesce(converged_at, ?) ELSE converged_at END WHERE id = ?`)
        .run(now, status, status, now, event.id);
    }
  });

  const before = await readback(relays, event, read);
  record('preflight', before);
  const holding = new Set(before.filter(outcome => outcome.exact).map(outcome => outcome.relay));
  const missing = relays.filter(relay => !holding.has(relay));
  if (missing.length) {
    if (check) {
      // Rechecked after the ID preflight, at the send itself.
      const found = await latest(event.kind, { relays, read, author });
      try {
        check(found);
      } catch (error) {
        lock.fenced(now => found.event && raise(db, found.event, 'observed', now));
        if (error instanceof Stale) {
          const sent = db.prepare(`SELECT 1 FROM account_attempts WHERE event = ? AND sent_at IS NOT NULL`).get(event.id);
          finish(sent || db.prepare('SELECT delivered_at FROM account_events WHERE id = ?').get(event.id).delivered_at
            ? 'superseded' : 'voided', { latest: summary(found) });
        } else {
          finish('postponed', { latest: summary(found) });
        }
        throw error;
      }
    }
    lock.fenced(now => {
      db.prepare("UPDATE account_attempts SET status = 'sending', sent_at = ? WHERE id = ?").run(now, id);
      if (event.kind !== 1) raise(db, event, 'sending', now);
    });
    record('acknowledgments', await Promise.all(missing.map(relay => send(relay, event))));
  }
  const after = await readback(relays, event, read);
  record('readbacks', after);
  for (const outcome of after) if (outcome.exact) holding.add(outcome.relay);
  const delivered = db.prepare('SELECT delivered_at FROM account_events WHERE id = ?').get(event.id).delivered_at;
  let status;
  let found;
  if (event.kind === 1) {
    status = exitStatus(delivered !== null, holding.size >= QUORUM, false);
  } else {
    found = await latest(event.kind, { relays, read, author });
    lock.fenced(now => found.event && raise(db, found.event, 'observed', now));
    const superseded = Boolean(found.event) && found.event.id !== event.id && newer(found.event, event);
    status = exitStatus(delivered !== null, found.event?.id === event.id && found.agree >= QUORUM, superseded);
  }
  finish(status, found ? { latest: summary(found) } : {});
  return { id: event.id, status, base: row.base, delivered_at: delivered, holding: holding.size,
    readbacks: after.map(({ relay, status: outcome, exact }) => ({ relay, status: outcome, exact })),
    ...(found ? { latest: summary(found) } : {}) };
}

// Before a new edit of a kind, settle what this store already sent for it: an earlier send older than the
// high-water revision is superseded, and the high-water revision itself, when it is our own stored event that a
// quorum does not yet serve, is redelivered byte for byte. An edit waits until that converges.
export async function recover(ctx, lock, kind, found) {
  const { db } = ctx;
  const local = known(db, kind);
  const pending = db.prepare(`SELECT * FROM account_events e WHERE kind = ? AND resolved_at IS NULL AND
    (delivered_at IS NOT NULL OR EXISTS (SELECT 1 FROM account_attempts a WHERE a.event = e.id AND a.sent_at IS NOT NULL))`)
    .all(kind);
  for (const row of pending) {
    if (local && row.id !== local.id && newer(local, JSON.parse(row.event))) {
      lock.fenced(now => db.prepare(`UPDATE account_events SET resolved_at = ?, resolution = 'superseded'
        WHERE id = ? AND resolved_at IS NULL`).run(now, row.id));
    }
  }
  const own = local && db.prepare('SELECT * FROM account_events WHERE id = ?').get(local.id);
  if (!own || own.resolution === 'voided' || newer(found.event, local)) return null;
  if (found.event?.id === own.id && found.agree >= QUORUM) {
    lock.fenced(now => db.prepare(`UPDATE account_events SET resolved_at = coalesce(resolved_at, ?),
      resolution = coalesce(resolution, 'converged'), converged_at = coalesce(converged_at, ?) WHERE id = ?`)
      .run(now, now, own.id));
    return null;
  }
  const result = await attempt(ctx, lock, own, resend(local));
  return result.status === 'converged' ? null : { ...result,
    recovering: 'An earlier send of this kind must settle before a new edit; rerun the command' };
}
