// The Worker owns signed events. The page watches only the statuses its composers retain.
import type { Transport } from './client-transport.ts';
import type { FromEngine, NoteOutboxStatus, Row } from './protocol.ts';

export function createNoteOutbox(transport: Transport) {
  type Watch = (status: NoteOutboxStatus | undefined) => void;
  // At most one watch per retained account and draft. Different signers
  // can supply the same draft key. Neither a row nor a receipt crosses it.
  const watches = new Map<string, { key: string; update: Watch; shown?: (id: string) => void }>();
  const identity = (account: string, key: string) => `${account}:${key}`;
  const drawn = (rows: readonly Row[]): void => {
    for (const row of rows)
      if (row.kind === 'note' && row.pending && row.noteKey)
        watches.get(identity(row.author.pubkey, row.noteKey))?.shown?.(row.id);
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  let connected = false;
  let queued = false;

  const poll = (): void => {
    if (!connected || !watches.size || queued || document.visibilityState === 'hidden') return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (!connected) return;
      const keys = [...new Set([...watches.values()].map(({ key }) => key))];
      for (let i = 0; i < keys.length; i += 128)
        transport.post({ t: 'note.outbox', keys: keys.slice(i, i + 128) });
    });
  };
  const wake = (event?: Event): void => {
    if (!connected) return;
    transport.post(
      event?.type === 'online' ? { t: 'note.wake', online: true } : { t: 'note.wake' },
    );
    poll();
  };
  const visible = (): void => {
    if (document.visibilityState !== 'hidden') wake();
  };
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);
  return {
    watch(account: string, key: string, update: Watch, shown?: (id: string) => void): () => void {
      const token = identity(account, key);
      const listener = { key, update, shown };
      watches.set(token, listener);
      timer ??= setInterval(poll, 1_000);
      poll();
      return () => {
        if (watches.get(token) !== listener) return;
        watches.delete(token);
        if (!watches.size) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
    receive(msg: FromEngine): boolean {
      if (msg.t === 'reconnect') connected = false;
      if (msg.t === 'ready' && !msg.accountError) {
        connected = true;
        poll();
      }
      if (msg.t === 'rows' && watches.size) drawn(msg.rows);
      if (msg.t === 'patch' && watches.size)
        for (const op of msg.ops)
          drawn(op.op === 'insert' ? op.rows : op.op === 'update' ? [op.row] : []);
      if (msg.t !== 'note.outbox') return false;
      const keys = new Set(msg.keys);
      const entries = new Map(msg.statuses.map((row) => [identity(row.account, row.key), row]));
      for (const [token, watch] of watches) {
        if (!keys.has(watch.key)) continue;
        const state = entries.get(token);
        if (state?.committed !== false) watch.update(state);
      }
      return true;
    },
    retry(key: string): void {
      transport.post({ t: 'note.wake', key });
      poll();
    },
    discard(key: string): void {
      transport.post({ t: 'note.discard', key });
      poll();
    },
    dispose(): void {
      connected = false;
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      clearInterval(timer);
      watches.clear();
    },
  };
}
