import type { ActivityOutput, ActivityQuery } from './activity-types.ts';
import type { Transport } from './client-transport.ts';
import type { FromEngine } from './protocol.ts';

export function createActivity(transport: Transport) {
  let serial = 0;
  const pending = new Map<
    string,
    {
      listen: (value: ActivityOutput) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const close = (req: string): void => {
    const entry = pending.get(req);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(req);
    transport.post({ t: 'activity.close', req });
  };
  return {
    watch(query: ActivityQuery, listen: (value: ActivityOutput) => void): () => void {
      if (pending.size >= 16) return () => {};
      const req = `activity-${++serial}`;
      pending.set(req, { listen, timer: setTimeout(() => close(req), 30_000) });
      transport.post({ t: 'activity', req, query });
      return () => close(req);
    },
    receive(message: FromEngine): boolean {
      if (message.t !== 'activity') return false;
      pending.get(message.req)?.listen(message);
      if (!message.pending) close(message.req);
      return true;
    },
    dispose(): void {
      for (const req of [...pending.keys()]) close(req);
    },
  };
}
