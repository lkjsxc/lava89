import type { Engine, SubHandlers, Subscription } from '../src/engine/client.ts';
import type { Accounts } from '../src/engine/client-api.ts';
import { createWalletClient } from '../src/engine/client-wallet.ts';
import type { FromEngine, Query, ToEngine } from '../src/engine/protocol.ts';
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
  const subs = new Map<string, SubHandlers>();
  let serial = 0;
  const post = (msg: ToEngine) => worker.postMessage(msg);
  const hint = () =>
    post({
      t: 'hint',
      hint: {
        visibleSubs: [...subs.keys()],
        pageHidden: false,
        idle: false,
        saveData: false,
      },
    });
  function open(query: Query, handlers: SubHandlers): Subscription {
    const id = 'wallet-person-' + ++serial;
    subs.set(id, handlers);
    post({ t: 'open', sub: id, query });
    return {
      id,
      near() {},
      window: (anchor, before, after) => post({ t: 'window', sub: id, anchor, before, after }),
      visible: hint,
      close: () => {
        subs.delete(id);
        post({ t: 'close', sub: id });
        hint();
      },
    };
  }
  const listener = (e: MessageEvent<FromEngine>) => {
    const msg = e.data;
    if (wallet.receive(msg)) return;
    if (msg.t === 'rows') subs.get(msg.sub)?.rows(msg.rows, msg.atTop, msg.atBottom);
    if (msg.t === 'state') subs.get(msg.sub)?.state?.(msg.state);
    if (msg.t === 'patch') subs.get(msg.sub)?.patch(msg.ops);
  };
  worker.addEventListener('message', listener);
  const el = document.createElement('main');
  document.body.append(el);
  const engine = {
    accounts,
    wallet,
    open,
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
