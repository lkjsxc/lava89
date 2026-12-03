import type { Signal } from '../shared/signal.ts';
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
  const watchers = new Map<string, { account: string; receive(state: WalletState): void }>();
  const close = (req: string) => {
    if (watchers.delete(req)) transport.post({ t: 'wallet.close', req });
  };
  const reset = () => {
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
      if (account === accounts.get().active)
        transport.post({ t: 'wallet.command', req, account, command });
      return req;
    },
  };
  return {
    ...client,
    receive(message: FromEngine) {
      if (message.t !== 'wallet.state') return false;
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
