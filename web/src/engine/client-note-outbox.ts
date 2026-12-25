// The Worker owns signed events. The page watches only the statuses its composers retain.
import type { Transport } from './client-transport.ts';
import type { FromEngine, NoteOutboxStatus, Row } from './protocol.ts';

export function createNoteOutbox(transport: Transport) {
  type Watch = (status: NoteOutboxStatus | undefined) => void;
  // At most one watch per retained account and draft. Different signers
  // can supply the same draft key. Neither a row nor a receipt crosses it.
  type Listener = {
    account: string;
    key: string;
    update: Watch;
    shown?: (id: string) => void;
    /** The reader discarded this post. A Worker being replaced can lose the message, so it is repeated. */
    discarded?: boolean;
  };
  const watches = new Map<string, Listener>();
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
      const groups = new Map<string, string[]>();
      for (const { account, key } of watches.values()) {
        const keys = groups.get(account) ?? [];
        keys.push(key);
        groups.set(account, keys);
      }
      for (const [account, keys] of groups)
        for (let i = 0; i < keys.length; i += 128)
          transport.post({ t: 'note.outbox', account, keys: keys.slice(i, i + 128) });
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
      const listener: Listener = { account, key, update, shown };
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
        if (watch.account !== msg.account || !keys.has(watch.key)) continue;
        const state = entries.get(token);
        if (watch.discarded && state?.phase === 'retrying')
          transport.post({ t: 'note.discard', account: watch.account, key: watch.key });
        if (state?.committed !== false) watch.update(state);
      }
      return true;
    },
    retry(account: string, key: string): void {
      const watch = watches.get(identity(account, key));
      if (watch) watch.discarded = false;
      transport.post({ t: 'note.wake', account, key });
      poll();
    },
    discard(account: string, key: string): void {
      const watch = watches.get(identity(account, key));
      if (watch) watch.discarded = true;
      transport.post({ t: 'note.discard', account, key });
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
