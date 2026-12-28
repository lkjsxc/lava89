import { createSignal } from '../shared/signal.ts';
import type { ActionWindowLabel, ActionWindowUpdate } from './action-window-types.ts';
import type { ActResult, ActWatch, Transport } from './client.ts';
import type { Action, Failure } from './protocol.ts';

type Details = { account: string; label: ActionWindowLabel };
type Entry = Details &
  (
    | { phase: 'pending'; deadline: number }
    | { phase: 'sending' | 'cancelled' }
    /** A relay holds the signed change: `relays` that said so when the result came (owner Post 258300). */
    | { phase: 'saved'; relays: number }
    | { phase: 'failed'; action: Action; error?: Failure; watch?: ActWatch; signed?: string }
  );
export type ActionWindowEntry = Entry & { req: string };
export type ActionWindowRetry = Details & {
  previous: string;
  action: Action;
  watch?: ActWatch;
  signed?: string;
};

/** What a change is about, whichever way it goes: following someone and unfollowing them are the same thing twice. */
const subject = (action: Action): string => JSON.stringify({ ...action, on: undefined });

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
    const settled = [...entries].filter(
      ([, e]) => e.phase === 'cancelled' || e.phase === 'failed' || e.phase === 'saved',
    );
    for (const [old] of settled.slice(0, -3)) drop(old);
    draw();
  };
  const fade = (req: string, ms: number): void => {
    if (!entries.has(req)) return;
    clearTimeout(timers.get(req));
    timers.set(
      req,
      setTimeout(() => {
        drop(req);
        draw();
      }, ms),
    );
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
    dismiss(req: string): void {
      if (entries.get(req)?.phase !== 'failed') return;
      drop(req);
      draw();
    },
    /** The reader does the same thing again: the notice that it failed before has nothing left to say. */
    replace(action: Action): void {
      const about = subject(action);
      const old = [...entries].filter(
        ([, e]) => e.phase === 'failed' && subject(e.action) === about,
      );
      for (const [req] of old) drop(req);
      if (old.length) draw();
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
        fade(msg.req, 2000);
      } else {
        show(msg.req, { ...entry, phase: 'sending' });
      }
    },
    result(result: ActResult, action: Action, watch?: ActWatch, signed?: string): void {
      const entry = entries.get(result.req);
      if (!entry) return;
      if (entry.phase === 'cancelled') return;
      if (result.ok) {
        // Said, not silently dropped: the change is on a relay now, for the account the notice shows.
        const relays = result.delivery?.filter((r) => r.state === 'ok').length ?? 0;
        show(result.req, { account: entry.account, label: entry.label, phase: 'saved', relays });
        fade(result.req, 3000);
      } else {
        show(result.req, { ...entry, phase: 'failed', action, error: result.error, watch, signed });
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
