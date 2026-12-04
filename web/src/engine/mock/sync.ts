import type { FromEngine, SyncRecord, ToEngine } from '../protocol.ts';
import { canonical, newer } from '../record-sync-meta.ts';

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
        return record && operation.known?.[tag] !== record.id ? [record] : [];
      });
      post({ t: 'sync.result', req, status: 'ok', records: found });
    } else if (records.size < 16 || records.has(key(operation.tag))) {
      const previous = records.get(key(operation.tag));
      if (
        previous &&
        (!operation.after || !newer(operation.after, previous)) &&
        canonical(previous.content) === canonical(operation.content)
      ) {
        post({ t: 'sync.result', req, status: 'unchanged', records: [previous] });
        return true;
      }
      const record = {
        tag: operation.tag,
        at: Math.max(
          Math.floor(Date.now() / 1000),
          Math.max(previous?.at ?? -1, operation.after?.at ?? -1) + 1,
        ),
        id: (++serial).toString(16).padStart(64, '0'),
        content: operation.content,
      };
      records.set(key(operation.tag), record);
      post({ t: 'sync.result', req, status: 'ok', records: [record] });
    } else post({ t: 'sync.result', req, status: 'busy', records: [] });
    return true;
  };
}
