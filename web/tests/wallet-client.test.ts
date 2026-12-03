import { describe, expect, it } from 'vitest';
import type { Accounts } from '../src/engine/client-api.ts';
import { createWalletClient } from '../src/engine/client-wallet.ts';
import { walletFixtures } from '../src/engine/mock/wallet-fixtures.ts';
import type { ToEngine } from '../src/engine/protocol.ts';
import type { WalletState } from '../src/engine/wallet-types.ts';
import { createSignal } from '../src/shared/signal.ts';

describe('wallet client account lease', () => {
  it('clears immediately on switching/sign-out and ignores late replies', () => {
    const accounts = createSignal<Accounts>({ accounts: [], active: 'alice' });
    const posts: ToEngine[] = [];
    const seen: WalletState[] = [];
    const client = createWalletClient(
      { post: (msg) => posts.push(msg), listen() {}, close() {} },
      accounts,
    );
    client.watch('alice', (state) => seen.push(state));
    const watch = posts.at(-1);
    if (watch?.t !== 'wallet.watch') throw new Error('missing watch');
    const ready = walletFixtures('alice').ready!;
    client.receive({ t: 'wallet.state', req: watch.req, state: ready });
    expect(seen.at(-1)?.mints[0]?.available).toBe(1280);
    accounts.set({ accounts: [], active: 'bob' });
    expect(posts.at(-1)).toEqual({ t: 'wallet.close', req: watch.req });
    expect(seen.at(-1)?.phase).toBe('signed-out');
    client.receive({ t: 'wallet.state', req: watch.req, state: ready });
    expect(seen.at(-1)?.mints).toEqual([]);
    client.watch('bob', (state) => seen.push(state));
    accounts.set({ accounts: [] });
    expect(seen.at(-1)?.phase).toBe('signed-out');
    client.dispose();
  });
  it('closes watch and rejects wrong account command', () => {
    const accounts = createSignal<Accounts>({ accounts: [], active: 'alice' });
    const posts: ToEngine[] = [];
    const client = createWalletClient(
      { post: (msg) => posts.push(msg), listen() {}, close() {} },
      accounts,
    );
    const lease = client.watch('alice', () => {});
    client.command('bob', { type: 'refresh' });
    expect(posts).toHaveLength(1);
    lease.close();
    expect(posts.at(-1)?.t).toBe('wallet.close');
    client.dispose();
  });
});
