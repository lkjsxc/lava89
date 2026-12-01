import { h } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { ability } from './can.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';
import { zapSats } from './zap-receipts.ts';

export function walletEntry(env: ViewEnv, refresh: () => void) {
  const { engine } = env;
  const connected = () =>
    engine.accounts.get().accounts.find((row) => row.author.pubkey === engine.me())?.wallet;
  let draft = '';
  let account = engine.me();
  let asked = '';
  let previousBalance: number | undefined;
  let wasConnected = !!connected();
  let busy = false;
  let disposed = false;
  const available = () => {
    const info = engine.info.get();
    // The development fixture has no payment service. Loopback wallet tests exercise the actual Worker.
    return !!info && info.version >= 25 && info.engine !== 'mock';
  };
  const input = h('input', {
    type: 'password',
    autocomplete: 'off',
    'aria-label': t('wallet.paste'),
    placeholder: t('wallet.paste'),
    onbeforeinput: (event) => event.preventDefault(),
    oninput: () => {
      input.value = draft ? '••••••••' : '';
    },
    onpaste: (event) => {
      event.preventDefault();
      const value = (event as ClipboardEvent).clipboardData?.getData('text/plain').trim() ?? '';
      draft = value.length <= 4096 ? value : '';
      input.value = draft ? '••••••••' : '';
      draw();
    },
  });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, t('wallet.connect'));
  const form = h(
    'form',
    { class: 'actions wallet-form', onsubmit: (event) => (event.preventDefault(), void save()) },
    input,
    submit,
  );
  const disconnect = h(
    'button',
    { class: 'btn', type: 'button', onclick: () => void remove() },
    t('wallet.disconnect'),
  );
  const name = h('bdi');
  const amount = h('span', { class: 'muted' });
  const wallet = h(
    'div',
    { class: 'actions wallet-connected', hidden: true },
    name,
    amount,
    disconnect,
  );
  const status = h('div', { class: 'muted wallet-status', role: 'status' });
  const group = t('wallet.group');
  const node = frame(group, t('wallet.title'), null, form, wallet, status);
  node.dataset.entry = 'wallet';

  function clear(): void {
    draft = '';
    input.value = '';
  }
  function draw(): void {
    const current = connected();
    const ready = ability(engine) === 'ok';
    form.hidden = !!current || !ready;
    wallet.hidden = !current;
    input.disabled = busy || !ready;
    submit.disabled = busy || !draft || !ready;
    disconnect.disabled = busy;
    name.textContent = current?.name ?? '';
    amount.textContent =
      current?.balanceMsat === undefined
        ? ''
        : t('wallet.balance', { amount: zapSats(current.balanceMsat) });
    if (!ready && !current) status.textContent = t('wallet.unlock');
    else if (status.textContent === t('wallet.unlock')) status.textContent = '';
  }
  function readBalance(): void {
    const current = connected();
    if (
      !env.visible.get() ||
      !available() ||
      !current?.canBalance ||
      asked === engine.me() ||
      ability(engine) !== 'ok'
    )
      return;
    asked = engine.me();
    void engine.act({ a: 'wallet.balance', as: asked });
  }
  async function save(): Promise<void> {
    if (!draft || busy || !available() || ability(engine) !== 'ok') return;
    const as = engine.me();
    busy = true;
    const pending = engine.act({ a: 'wallet.connect', as, uri: draft });
    clear();
    status.textContent = t('wallet.connecting');
    draw();
    const result = await pending;
    if (disposed) return;
    busy = false;
    if (as === engine.me()) status.textContent = result.ok ? '' : t('wallet.failed');
    draw();
    readBalance();
  }
  async function remove(): Promise<void> {
    if (busy || !connected()) return;
    const as = engine.me();
    busy = true;
    draw();
    const result = await engine.act({ a: 'wallet.disconnect', as });
    if (disposed) return;
    busy = false;
    if (as === engine.me()) status.textContent = result.ok ? '' : t('wallet.disconnectFailed');
    asked = '';
    draw();
  }
  const changed = () => {
    if (account !== engine.me()) {
      account = engine.me();
      status.textContent = '';
      clear();
    }
    const current = connected();
    const amount = current?.balanceMsat;
    if (!current || (previousBalance !== undefined && amount === undefined)) asked = '';
    previousBalance = amount;
    draw();
    readBalance();
    if (wasConnected !== !!current) {
      wasConnected = !!current;
      refresh();
    }
  };
  const off = engine.accounts.subscribe(changed);
  const info = engine.info.subscribe(readBalance);
  const visible = env.visible.subscribe((on) => {
    if (on) readBalance();
    else {
      asked = '';
      clear();
      draw();
    }
  });
  const entry: Entry = {
    group,
    node,
    text: searchText(both('wallet.group'), both('wallet.title'), both('wallet.paste')),
    sync: () => !!connected(),
  };
  draw();
  readBalance();
  return {
    entry,
    available,
    dispose() {
      disposed = true;
      clear();
      off();
      info();
      visible();
    },
  };
}
