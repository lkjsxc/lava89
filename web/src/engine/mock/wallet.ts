import type { FromEngine, ToEngine } from '../protocol.ts';
import type { WalletState } from '../wallet-types.ts';
import { walletFixtures } from './wallet-fixtures.ts';

export function createWalletMock(post: (msg: FromEngine) => void) {
  const watchers = new Map<string, string>();
  let active: string | undefined;
  let chosen = 'ready';
  const pick = (account: string): WalletState => {
    const all = walletFixtures(account);
    return all[chosen] ?? all.ready!;
  };
  const publish = (account: string, state: WalletState) => {
    for (const [req, owner] of watchers)
      if (owner === account) post({ t: 'wallet.state', req, state });
  };
  return {
    observe(msg: FromEngine) {
      if (msg.t !== 'accounts') return;
      active = msg.active;
      for (const [req, account] of watchers)
        if (active !== account) {
          watchers.delete(req);
          post({ t: 'wallet.state', req, state: walletFixtures(account).signedOut! });
        }
    },
    handle(msg: ToEngine) {
      if (msg.t === 'wallet.watch') {
        const fixtures = walletFixtures(msg.account);
        if (active !== msg.account)
          post({ t: 'wallet.state', req: msg.req, state: fixtures.signedOut! });
        else {
          watchers.set(msg.req, msg.account);
          post({ t: 'wallet.state', req: msg.req, state: pick(msg.account) });
        }
      } else if (msg.t === 'wallet.close') watchers.delete(msg.req);
      else if (msg.t === 'wallet.command') {
        if (msg.account !== active) return true;
        const base = pick(msg.account);
        if (msg.command.type === 'setup') {
          const fixtures = walletFixtures(msg.account);
          if (base.setup === 'missing') {
            if (!msg.command.confirm) {
              chosen = 'setupTrust';
              const preview = fixtures.setupTrust!;
              publish(msg.account, {
                ...preview,
                operations: preview.operations.map((op) => ({ ...op, id: msg.req })),
              });
              return true;
            }
            if (chosen === 'setupTrust' && msg.command.confirm === 'mock-approval') {
              chosen = 'setupComplete';
              publish(msg.account, {
                ...fixtures.setupComplete!,
                operations: [{ id: msg.req, type: 'setup', phase: 'complete', retryable: false }],
              });
              return true;
            }
          }
          publish(msg.account, {
            ...base,
            operations: [
              { id: msg.req, type: 'setup', phase: 'failed', error: 'conflict', retryable: false },
            ],
          });
          return true;
        }
        if (msg.command.type === 'redeem' || msg.command.type === 'retry') {
          const event = msg.command.type === 'redeem' ? msg.command.event : msg.command.operation;
          const incoming = base.incoming?.find(
            (row) => row.event === event && row.phase !== 'redeemed',
          );
          if (incoming) {
            chosen = 'redeemPending';
            const pending = walletFixtures(msg.account).redeemPending!;
            publish(msg.account, {
              ...pending,
              operations: pending.operations.map((op) => ({ ...op, id: msg.req })),
            });
            return true;
          }
        }
        publish(msg.account, {
          ...base,
          operations: [
            {
              id: msg.req,
              type: msg.command.type,
              phase: msg.command.type === 'refresh' ? 'complete' : 'unsupported',
              retryable: false,
            },
          ],
        });
      } else return false;
      return true;
    },
    /** The fixture a test or a screenshot asked for; an unknown name keeps `ready`. */
    choose(name?: string) {
      chosen = name ?? 'ready';
    },
    dispose: () => watchers.clear(),
  };
}
