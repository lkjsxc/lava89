import type { FromEngine, ToEngine } from '../protocol.ts';
import type { WalletOperation, WalletState } from '../wallet-types.ts';
import { walletFixtures } from './wallet-fixtures.ts';

export function createWalletMock(post: (msg: FromEngine) => void) {
  const watchers = new Map<string, string>();
  let active: string | undefined;
  let chosen = 'ready';
  let current: WalletState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const pick = (account: string): WalletState => {
    const all = walletFixtures(account);
    return current ?? all[chosen] ?? all.ready!;
  };
  const publish = (account: string, state: WalletState) => {
    if (account !== active || !watchers.size) return;
    current = state;
    for (const [req, owner] of watchers)
      if (owner === account) post({ t: 'wallet.state', req, state });
  };
  const later = (fn: () => void) => {
    stop();
    timer = setTimeout(() => {
      timer = undefined;
      fn();
    }, 700);
  };
  return {
    observe(msg: FromEngine) {
      if (msg.t !== 'accounts') return;
      if (active !== msg.active) {
        stop();
        current = undefined;
      }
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
      } else if (msg.t === 'wallet.close') {
        watchers.delete(msg.req);
        if (!watchers.size) {
          stop();
          current = undefined;
        }
      } else if (msg.t === 'wallet.command') {
        if (msg.account !== active || timer) return true;
        const base = pick(msg.account);
        const cmd = msg.command;
        const op = (
          phase: WalletOperation['phase'],
          extra: Partial<WalletOperation> = {},
        ): WalletOperation => ({ id: msg.req, type: cmd.type, phase, retryable: false, ...extra });
        const emit = (state: WalletState, operation: WalletOperation) =>
          publish(msg.account, { ...state, operations: [operation] });
        if (cmd.type === 'deposit' || cmd.type === 'check' || cmd.type === 'send') {
          chosen =
            cmd.type === 'deposit'
              ? 'depositQuote'
              : cmd.type === 'check'
                ? 'depositComplete'
                : 'sendComplete';
          const result = walletFixtures(msg.account)[chosen]!;
          publish(msg.account, {
            ...result,
            operations: result.operations.map((op) => ({ ...op, id: msg.req })),
          });
          return true;
        }
        if (cmd.type === 'setup') {
          if (base.setup === 'missing' && !cmd.confirm) {
            const mints = cmd.mints.map((url) => ({
              url,
              keysets: ['0000000000000001'],
              keyFingerprint: 'a'.repeat(64),
            }));
            const checks = mints.map((m) =>
              m.url.includes('problem') || !m.url.startsWith('https://')
                ? { phase: 'problem' as const, error: 'invalid-mint' as const }
                : { phase: 'ready' as const },
            );
            emit(base, op('checking', { setupMints: mints.map(() => ({ phase: 'checking' })) }));
            later(() => {
              const approved = mints.filter((_, i) => checks[i]?.phase === 'ready');
              emit(
                base,
                approved.length
                  ? op('awaiting-trust', {
                      setupMints: checks,
                      setupPreview: {
                        approval: 'mock-approval',
                        expiresAt: Date.now() + 120_000,
                        mints: approved,
                        relays: cmd.relays,
                      },
                    })
                  : op('failed', { error: 'invalid-mint', setupMints: checks }),
              );
            });
            return true;
          }
          const preview = base.operations.find((o) => o.setupPreview)?.setupPreview;
          if (
            base.setup === 'missing' &&
            preview &&
            cmd.confirm === preview.approval &&
            JSON.stringify(cmd.mints) === JSON.stringify(preview.mints.map((m) => m.url))
          ) {
            const total = cmd.relays.length;
            emit(base, op('publishing', { setupProgress: { saved: 0, total } }));
            later(() => {
              emit(base, op('publishing', { setupProgress: { saved: 1, total } }));
              later(() => {
                const ready = walletFixtures(msg.account).setupComplete!;
                emit(
                  {
                    ...ready,
                    nutzapInfo: {
                      ...ready.nutzapInfo,
                      relays: cmd.relays,
                      mints: cmd.mints.map((url) => ({ url, units: ['sat'] })),
                    },
                  },
                  op('complete'),
                );
              });
            });
            return true;
          }
          emit(base, op('failed', { error: 'conflict' }));
          return true;
        }
        if (cmd.type === 'redeem' || cmd.type === 'retry') {
          const event = cmd.type === 'redeem' ? cmd.event : cmd.operation;
          const incoming = base.incoming?.find((r) => r.event === event && r.phase !== 'redeemed');
          if (incoming && base.nutzapInfo.mints.some((m) => m.url === incoming.mint)) {
            emit(base, op('swapping', { event }));
            later(() => {
              const mints = base.mints.map((m) =>
                m.url === incoming.mint && m.unit === incoming.unit
                  ? { ...m, available: m.available + incoming.amount }
                  : m,
              );
              if (!mints.some((m) => m.url === incoming.mint && m.unit === incoming.unit))
                mints.push({
                  url: incoming.mint,
                  unit: incoming.unit,
                  available: incoming.amount,
                  pending: 0,
                  unverified: 0,
                  spent: 0,
                  verification: 'verified',
                });
              emit(
                {
                  ...base,
                  mints,
                  incoming: base.incoming?.map((r) =>
                    r.event === event ? { ...r, phase: 'redeemed' } : r,
                  ),
                  activity: [
                    {
                      id: 'mock-receipt-' + event,
                      at: Date.now(),
                      direction: 'in',
                      amount: incoming.amount,
                      unit: incoming.unit,
                      redeemed: [event],
                    },
                    ...base.activity,
                  ],
                },
                op('complete', { event }),
              );
            });
            return true;
          }
          emit(base, op('failed', { event, error: 'invalid-event' }));
          return true;
        }
        emit(base, op(cmd.type === 'refresh' ? 'complete' : 'unsupported'));
      } else return false;
      return true;
    },
    choose(name?: string) {
      chosen = name ?? 'ready';
      current = undefined;
      stop();
    },
    dispose: () => {
      stop();
      watchers.clear();
    },
  };
}
