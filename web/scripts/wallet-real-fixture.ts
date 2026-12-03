import type { Engine, SubHandlers, Subscription } from '../src/engine/client.ts';
import type { Accounts } from '../src/engine/client-api.ts';
import { createWalletClient } from '../src/engine/client-wallet.ts';
import { createZapClient } from '../src/engine/client-zaps.ts';
import type { Author, FromEngine, Query, ToEngine } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountWallet } from '../src/views/wallet.ts';
import { mountZapTab } from '../src/views/zap-tab.ts';

// Test-only bridge into the actual Worker initialized by the isolated local mint browser harness.
export function mount(
  worker: Worker,
  pubkey: string,
  zap?: { event: string; author: Author },
): () => void {
  const accounts = createSignal<Accounts>({
    active: pubkey,
    accounts: [{ author: { pubkey, npub: '', name: '' }, signer: 'local', unread: 0 }],
  });
  const transport = {
    post: (message: ToEngine) => worker.postMessage(message),
    listen() {},
    close() {},
  };
  const wallet = createWalletClient(transport, accounts);
  const zaps = createZapClient(transport);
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
    if (msg.t === 'zap.quote' || msg.t === 'zap.receipts') zaps.receive(msg);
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
    zaps,
    open,
    me: () => pubkey,
    info: createSignal({ version: 27, engine: 'fixture' }),
  } as unknown as Engine;
  const instance = 'real-wallet-fixture';
  if (zap) saveViewState(instance, { target: { k: 'event', id: zap.event }, author: zap.author });
  const env = {
    engine,
    instance,
    settings: createSettings(pubkey),
    layer: el,
    visible: createSignal(true),
    open() {},
    setTitle() {},
  } as unknown as ViewEnv;
  const dispose = zap ? mountZapTab(el, env) : mountWallet(el, env);
  return () => {
    dispose();
    wallet.dispose();
    zaps.dispose();
    worker.removeEventListener('message', listener);
    el.remove();
  };
}
