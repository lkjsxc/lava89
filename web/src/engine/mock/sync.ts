import type { FromEngine, SyncRecord, ToEngine } from '../protocol.ts';
export function createMockSync(post: (message: FromEngine) => void) {
  const records = new Map<string, SyncRecord>(); // fixture only; at most 16 records
  let serial = 0;
  return (message: ToEngine): boolean => {
    if (message.t === 'sync.cancel') return true;
    if (message.t !== 'sync.request') return false;
    const { operation, account, req } = message;
    const key = (tag: string): string => `${account}:${tag}`;
    if (operation.op === 'read') {
      const found = operation.tags.flatMap((tag) => {
        const record = records.get(key(tag));
        return record ? [record] : [];
      });
      post({ t: 'sync.result', req, status: 'ok', records: found });
    } else if (records.size < 16 || records.has(key(operation.tag))) {
      const record = {
        tag: operation.tag,
        at: Math.floor(Date.now() / 1000),
        id: `mock-${++serial}`,
        content: operation.content,
      };
      records.set(key(operation.tag), record);
      post({ t: 'sync.result', req, status: 'ok', records: [record] });
    } else post({ t: 'sync.result', req, status: 'busy', records: [] });
    return true;
  };
}
