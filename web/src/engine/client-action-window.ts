import { createSignal } from '../shared/signal.ts';
import type { ActionWindowLabel, ActionWindowUpdate } from './action-window-types.ts';
import type { ActResult, ActWatch, Transport } from './client.ts';
import type { Action } from './protocol.ts';

type Details = { account: string; label: ActionWindowLabel };
type Entry = Details &
  (
    | { phase: 'pending'; deadline: number }
    | { phase: 'sending' | 'cancelled' }
    | { phase: 'failed'; action: Action; watch?: ActWatch; signed?: string }
  );
export type ActionWindowEntry = Entry & { req: string };
export type ActionWindowRetry = Details & {
  previous: string;
  action: Action;
  watch?: ActWatch;
  signed?: string;
};

export function createActionWindows(transport: Transport) {
  const entries = new Map<string, Entry>(); // Bound by transport requests and three settled notices.
  const rows = createSignal<readonly ActionWindowEntry[]>([]);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const draw = (): void =>
    rows.set([...entries].reverse().map(([req, entry]) => ({ req, ...entry })));
  const drop = (req: string): void => {
    clearTimeout(timers.get(req));
    timers.delete(req);
    entries.delete(req);
  };
  const show = (req: string, entry: Entry): void => {
    entries.set(req, entry);
    const settled = [...entries].filter(([, e]) => e.phase === 'cancelled' || e.phase === 'failed');
    for (const [old] of settled.slice(0, -3)) drop(old);
    draw();
  };
  return {
    rows,
    cancel(req: string): void {
      if (entries.get(req)?.phase === 'pending')
        transport.post({ t: 'action.window', op: 'cancel', req });
    },
    flush(): void {
      transport.post({ t: 'action.window', op: 'flush' });
    },
    start(req: string, retry?: ActionWindowRetry): void {
      if (!retry) return;
      drop(retry.previous);
      show(req, { account: retry.account, label: retry.label, phase: 'sending' });
    },
    update(msg: Exclude<ActionWindowUpdate, { phase: 'snapshot' }>): void {
      if (msg.phase === 'pending') {
        show(msg.req, {
          account: msg.account,
          label: msg.label,
          deadline: msg.deadline,
          phase: 'pending',
        });
        return;
      }
      const entry = entries.get(msg.req);
      if (!entry) return;
      if (msg.phase === 'superseded') {
        drop(msg.req);
        draw();
      } else if (msg.phase === 'cancelled') {
        show(msg.req, { ...entry, phase: 'cancelled' });
        if (entries.has(msg.req))
          timers.set(
            msg.req,
            setTimeout(() => {
              drop(msg.req);
              draw();
            }, 2000),
          );
      } else {
        show(msg.req, { ...entry, phase: 'sending' });
      }
    },
    result(result: ActResult, action: Action, watch?: ActWatch, signed?: string): void {
      const entry = entries.get(result.req);
      if (!entry) return;
      if (entry.phase === 'cancelled') return;
      if (result.ok) {
        drop(result.req);
        draw();
      } else {
        show(result.req, { ...entry, phase: 'failed', action, watch, signed });
      }
    },
    retry(req: string): ActionWindowRetry | undefined {
      const entry = entries.get(req);
      if (entry?.phase === 'failed') return { ...entry, previous: req };
    },
    dispose(): void {
      for (const req of entries.keys()) drop(req);
      draw();
    },
  };
}
