import type { Transport } from './client-transport.ts';
import type { CheckError, CheckQuery, CheckState, FromEngine } from './protocol.ts';

// One caller per port. No replay or saved query after reconnect.
export function createCheckClient(transport: Transport) {
  let serial = 0;
  let ready = false;
  let visible = true;
  let active: string | undefined;
  let pending:
    | {
        req: string;
        sequence: number;
        receive(state: CheckState): void;
        release(cancel: boolean): void;
        fail(reason: CheckError, close?: boolean): void;
      }
    | undefined;
  const cancel = (): void => pending?.release(true);
  return {
    start(query: CheckQuery, receive: (state: CheckState) => void) {
      cancel();
      const req = `check-${++serial}`;
      const sent = ready && visible;
      const release = (cancel: boolean): void => {
        if (pending?.req !== req) return;
        pending = undefined;
        clearTimeout(timer);
        if (sent && cancel) transport.post({ t: 'check.close', req });
      };
      const fail = (reason: CheckError, close = true): void => {
        if (pending?.req !== req) return;
        const sequence = pending.sequence + 1;
        release(close);
        receive({
          sequence,
          terminal: true,
          observedAtMs: Date.now(),
          outcome: { k: 'rejected', reason },
        });
      };
      // Also bound a lost transport reply after the Worker's 10 s deadline.
      const timer = setTimeout(() => fail({ k: 'timeout' }), 12_000);
      pending = { req, sequence: 0, receive, release, fail };
      if (sent) transport.post({ t: 'check.start', req, query });
      else {
        const k = visible ? 'account-unavailable' : 'cancelled';
        queueMicrotask(() => fail({ k }));
      }
      return { id: req, close: () => release(true) };
    },
    receive(message: FromEngine): boolean {
      if (message.t === 'ready') {
        ready = !message.accountError;
        if (!ready) pending?.fail({ k: 'account-unavailable' }, false);
      }
      if (message.t === 'reconnect') {
        ready = false;
        pending?.fail({ k: 'cancelled' }, false);
      }
      if (message.t === 'accounts') {
        const changed = active !== message.active;
        active = message.active;
        if (changed) pending?.fail({ k: 'cancelled' });
      }
      if (message.t !== 'check.state') return false;
      const owner = pending;
      if (owner?.req === message.req && message.state.sequence > owner.sequence) {
        owner.sequence = message.state.sequence;
        if (message.state.terminal) owner.release(false);
        owner.receive(message.state);
      }
      return true;
    },
    visible(on: boolean) {
      visible = on;
      if (!on) cancel();
    },
    dispose() {
      ready = false;
      cancel();
    },
  };
}
