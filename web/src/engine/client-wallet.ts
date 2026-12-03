import type { Signal } from '../shared/signal.ts';
import { offerSound } from '../shared/sounds.ts';
import type { Accounts } from './client-api.ts';
import type { Transport } from './client-transport.ts';
import type { FromEngine } from './protocol.ts';
import type { WalletClient, WalletState } from './wallet-types.ts';

const empty = (phase: WalletState['phase'], account?: string): WalletState => ({
  account,
  phase,
  setup: 'unknown',
  discovery: 'loading',
  mints: [],
  activity: [],
  nutzapInfo: { phase: 'missing', relays: [], mints: [] },
  operations: [],
});
export function createWalletClient(transport: Transport, accounts: Signal<Accounts>) {
  let serial = 0;
  const soundSends = new Set<string>();
  let soundAccount = accounts.get().active;
  const watchers = new Map<string, { account: string; receive(state: WalletState): void }>();
  const close = (req: string) => {
    if (watchers.delete(req)) transport.post({ t: 'wallet.close', req });
  };
  const reset = () => {
    if (soundAccount !== accounts.get().active) {
      soundSends.clear();
      soundAccount = accounts.get().active;
    }
    for (const [req, watcher] of watchers) {
      if (watcher.account !== accounts.get().active) {
        close(req);
        watcher.receive(empty('signed-out'));
      }
    }
  };
  const off = accounts.subscribe(reset);
  const client: WalletClient = {
    watch(account, receive) {
      if (!account || account !== accounts.get().active) {
        receive(empty('signed-out'));
        return { close() {} };
      }
      if (watchers.size >= 8) {
        receive({ ...empty('failed', account), error: 'limit' });
        return { close() {} };
      }
      const req = `wallet-${++serial}`;
      watchers.set(req, { account, receive });
      receive(empty('loading', account));
      transport.post({ t: 'wallet.watch', req, account });
      return { close: () => close(req) };
    },
    command(account, command) {
      const req = `wallet-${++serial}`;
      if (account === accounts.get().active) {
        if (command.type === 'send' && soundSends.size < 64) soundSends.add(req);
        transport.post({ t: 'wallet.command', req, account, command });
      }
      return req;
    },
  };
  return {
    ...client,
    receive(message: FromEngine) {
      if (message.t !== 'wallet.state') return false;
      if (message.state.account === accounts.get().active) {
        for (const op of message.state.operations) {
          if (!soundSends.has(op.id)) continue;
          if (op.phase === 'complete' && op.paymentEvent) {
            soundSends.delete(op.id);
            offerSound('tink');
          } else if (
            op.phase === 'failed' ||
            op.phase === 'interrupted' ||
            op.phase === 'unsupported'
          ) {
            soundSends.delete(op.id);
          }
        }
      }
      const watcher = watchers.get(message.req);
      if (
        watcher &&
        watcher.account === accounts.get().active &&
        (message.state.account === watcher.account || message.state.phase === 'signed-out')
      )
        watcher.receive(message.state);
      return true;
    },
    reconnect() {
      soundSends.clear();
      // A replacement worker has no prior leases. Never retain balances over reconnect.
      for (const watcher of watchers.values()) watcher.receive(empty('loading', watcher.account));
    },
    ready() {
      for (const [req, watcher] of watchers)
        transport.post({ t: 'wallet.watch', req, account: watcher.account });
    },
    dispose() {
      off();
      for (const req of watchers.keys()) close(req);
    },
  };
}
