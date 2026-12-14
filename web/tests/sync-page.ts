import { vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SyncRecord, ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';

export const account = 'a'.repeat(64);
export const tag = 'lava89:wm:wide';
export const record = (at: number, content: unknown): SyncRecord => ({
  at,
  content,
  id: at.toString(16).padStart(64, '0'),
  tag,
});
export function page(orderByEdit = false) {
  const requests: Extract<ToEngine, { t: 'sync.request' }>[] = [];
  const checkpoints: Extract<ToEngine, { t: 'sync.persisted' }>[] = [];
  const client = createSyncClient({
    post(msg) {
      if (msg.t === 'sync.persisted') checkpoints.push(msg);
      if (msg.t === 'sync.request') requests.push(msg);
    },
    listen() {},
    close() {},
  });
  let value = 'initial';
  const sync = createRecordSync(client);
  const notify = sync.register(tag, {
    snapshot: () => value,
    orderByEdit,
    apply(v) {
      if (typeof v !== 'string') return false;
      value = v;
      return true;
    },
  });
  sync.session(account, true);
  return {
    client,
    sync,
    requests,
    checkpoints,
    edit(next: string) {
      value = next;
      notify();
    },
    observe(next: string) {
      value = next;
      notify('storage');
    },
    value: () => value,
    reply(req: string, status: string, ...records: SyncRecord[]) {
      client.receive({ t: 'sync.result', req, status, records });
      return vi.advanceTimersByTimeAsync(0);
    },
  };
}
