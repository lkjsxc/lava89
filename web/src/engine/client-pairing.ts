// The URI and its token live only in the engine signal, never in layout/view state.
import { createSignal } from '../shared/signal.ts';
import type { Transport } from './client-transport.ts';
import type { FromEngine, SignerPairing } from './protocol.ts';

export function createPairingClient(transport: Transport) {
  // The first pairing reply confirms this Worker handles pairing.
  const state = createSignal<SignerPairing | undefined>(undefined);
  let watchers = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const watch = (): void => {
    if (!disposed && watchers) transport.post({ t: 'signer.pairing.watch' });
  };
  const receiveState = (next: SignerPairing | undefined): void => {
    clearTimeout(timer);
    if (next?.phase === 'waiting') {
      const remaining = next.expiresAt - Date.now();
      if (remaining <= 0) {
        state.set({ phase: 'expired' });
        return;
      }
      timer = setTimeout(() => state.set({ phase: 'expired' }), Math.min(remaining, 300_000));
    }
    state.set(next);
  };
  return {
    state,
    acquire() {
      watchers++;
      if (watchers === 1) watch();
      let live = true;
      return () => {
        if (!live) return;
        live = false;
        watchers--;
      };
    },
    receive(message: FromEngine): boolean {
      if (disposed) return message.t === 'signer.pairing';
      if (message.t === 'ready' && !message.accountError) watch();
      if (message.t === 'reconnect') receiveState(undefined);
      if (message.t !== 'signer.pairing') return false;
      const { t: _kind, ...next } = message;
      receiveState(next);
      return true;
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      state.set(undefined);
    },
  };
}
