import { type Entry, propose } from './record-sync-entry.ts';
import {
  acknowledge,
  eligible,
  persist,
  QUIET_MS,
  refresh,
  serialize,
} from './record-sync-meta.ts';
import type { SyncClient } from './sync-types.ts';

export async function sendEdit(
  client: SyncClient,
  account: string,
  tag: string,
  entry: Entry,
  ready: () => boolean,
  current: () => boolean,
  schedule: () => void,
) {
  const start = () => {
    if (!ready() || entry.writing || entry.unsaved) return;
    const prior = entry.meta.edit;
    const shared = refresh(account, tag, entry);
    const { pending: sent, edit } = entry.meta;
    if (!sent || entry.refused === sent || (entry.orderByEdit && !eligible(sent))) return;
    if (entry.orderByEdit && prior !== edit) {
      entry.changed = Date.now();
      schedule();
      return;
    }
    if (!entry.orderByEdit && sent.length <= 32768 && shared.pending !== sent) return;
    entry.meta.attempt = Math.max(entry.meta.attempt, shared.attempt);
    if (entry.meta.attempt > Date.now()) entry.meta.attempt = -QUIET_MS;
    if (Date.now() - entry.meta.attempt < QUIET_MS) {
      schedule();
      return;
    }
    entry.writing = true;
    entry.meta.attempt = Date.now();
    if (!persist(account, tag, entry)) {
      entry.writing = false;
      return;
    }
    return { sent, edit };
  };
  const plan = serialize(account, tag, entry.orderByEdit, start);
  const job = plan instanceof Promise ? await plan : plan;
  if (!job || !current()) return;
  const { sent, edit } = job;
  if (entry.meta.edit !== edit) {
    entry.writing = false;
    schedule();
    return;
  }
  const result = await propose(client, account, tag, entry, sent, current);
  await serialize(account, tag, entry.orderByEdit, () => {
    if (!current()) return;
    entry.writing = false;
    const latest = refresh(account, tag, entry);
    entry.meta.attempt = Date.now();
    if (
      !entry.orderByEdit &&
      latest.pending &&
      latest.pending !== sent &&
      latest.pending !== entry.meta.pending
    )
      Object.assign(entry.meta, { pending: latest.pending, intentAt: latest.intentAt });
    const record = result.records.find((r) => r.tag === tag);
    if ((result.status === 'ok' || result.status === 'unchanged') && record)
      acknowledge(entry, record, sent, edit);
    else if (result.status === 'too-large') entry.refused = sent;
    if (!entry.meta.pending) entry.meta.intentAt = undefined;
    persist(account, tag, entry);
    // Retry a shared-worker rate conflict once the interval expires; offline/refusal waits for a new edit or wake.
    if (
      result.status === 'ok' ||
      result.status === 'unchanged' ||
      result.status === 'rate-limited' ||
      result.status === 'busy' ||
      entry.meta.edit !== edit ||
      entry.meta.pending !== sent
    )
      schedule();
  });
}
