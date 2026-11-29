// A history lookup never holds up the picker; Core owns freshness, aggregation and relay work.

import type { Transport } from './client-transport.ts';
import type { EmojiHistoryOutput, FromEngine } from './protocol.ts';

export function createEmojiHistory(transport: Transport) {
  let serial = 0;
  const pending = new Map<
    string,
    {
      account: string;
      listen: (value: EmojiHistoryOutput) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const close = (req: string): void => {
    const entry = pending.get(req);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(req);
    transport.post({ t: 'emoji.history.close', req });
  };
  return {
    watch(account: string, listen: (value: EmojiHistoryOutput) => void): () => void {
      if (!account || pending.size >= 16) return () => {};
      const req = `emoji-history-${++serial}`;
      pending.set(req, { account, listen, timer: setTimeout(() => close(req), 15_000) });
      transport.post({ t: 'emoji.history', req, account });
      return () => close(req);
    },
    receive(message: FromEngine): boolean {
      if (message.t !== 'emoji.history') return false;
      const entry = pending.get(message.req);
      if (!entry || message.account !== entry.account) return true;
      entry.listen(message);
      if (!message.pending) close(message.req);
      return true;
    },
    dispose(): void {
      for (const req of [...pending.keys()]) close(req);
    },
  };
}
