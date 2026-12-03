import type { Engine } from '../src/engine/client.ts';
import type { Accounts } from '../src/engine/client-api.ts';
import { createWalletClient } from '../src/engine/client-wallet.ts';
import type { FromEngine } from '../src/engine/protocol.ts';
import { createSignal } from '../src/shared/signal.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountWallet } from '../src/views/wallet.ts';

// Test-only bridge into the actual Worker initialized by the isolated local mint browser harness.
export function mount(worker: Worker, pubkey: string): () => void {
  const accounts = createSignal<Accounts>({
    active: pubkey,
    accounts: [{ author: { pubkey, npub: '', name: '' }, signer: 'local', unread: 0 }],
  });
  const wallet = createWalletClient(
    { post: (message) => worker.postMessage(message), listen() {}, close() {} },
    accounts,
  );
  const listener = (e: MessageEvent<FromEngine>) => wallet.receive(e.data);
  worker.addEventListener('message', listener);
  const el = document.createElement('main');
  document.body.append(el);
  const engine = {
    accounts,
    wallet,
    me: () => pubkey,
    info: createSignal({ version: 27, engine: 'fixture' }),
  } as unknown as Engine;
  const env = { engine, visible: createSignal(true), open() {} } as unknown as ViewEnv;
  const dispose = mountWallet(el, env);
  return () => {
    dispose();
    wallet.dispose();
    worker.removeEventListener('message', listener);
    el.remove();
  };
}
