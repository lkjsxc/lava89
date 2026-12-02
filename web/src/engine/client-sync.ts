import type { Transport } from './client-transport.ts';
import type { FromEngine, SyncOperation, SyncRecord } from './protocol.ts';

export type SyncReply = { status: string; records: readonly SyncRecord[] };
export type SyncClient = {
  request(account: string, operation: SyncOperation): Promise<SyncReply>;
  cancel(): void;
};
const cancelled: SyncReply = { status: 'cancelled', records: [] };
export function createSyncClient(transport: Transport) {
  const pending = new Map<string, (reply: SyncReply) => void>(); // at most eight finite jobs
  let serial = 0;
  const cancel = (): void => {
    if (!pending.size) return;
    transport.post({ t: 'sync.cancel' });
    for (const finish of pending.values()) finish(cancelled);
  };
  return {
    request(account: string, operation: SyncOperation): Promise<SyncReply> {
      if (pending.size >= 8) return Promise.resolve({ status: 'busy', records: [] });
      return new Promise((resolve) => {
        const req = `sync-${++serial}`;
        const finish = (reply: SyncReply): void => {
          clearTimeout(timer);
          pending.delete(req);
          resolve(reply);
        };
        const timer = setTimeout(() => finish({ status: 'offline', records: [] }), 25_000);
        pending.set(req, finish);
        transport.post({ t: 'sync.request', req, account, operation });
      });
    },
    receive(message: FromEngine): boolean {
      if (message.t !== 'sync.result') return false;
      pending.get(message.req)?.(message);
      return true;
    },
    cancel,
  };
}
