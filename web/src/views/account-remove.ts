import type { Account, Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { tellApart } from './tell-apart.ts';

export function createLocalRemoval(
  account: Account,
  replacement: boolean,
  accounts: () => readonly Author[],
  actions: { backup?: () => void; cancel(): void; confirm(): void },
) {
  const deadline = performance.now() + 5000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const title = h('b');
  const risk = h('p');
  const ack = h('input', { type: 'checkbox', 'data-f': 'remove-ack' });
  const backup = actions.backup
    ? h(
        'button',
        { class: 'btn', type: 'button', 'data-f': 'backup', onclick: actions.backup },
        t('account.backup'),
      )
    : null;
  const stop = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'cancel', onclick: actions.cancel },
    t('account.cancel'),
  );
  const drop = h('button', {
    class: 'btn danger',
    type: 'button',
    'data-f': replacement ? 'replace' : 'remove',
    disabled: true,
    onclick: () => {
      if (!disposed && ack.checked && performance.now() >= deadline) actions.confirm();
    },
  });
  const el = h(
    'div',
    { class: replacement ? 'aask aask-local aask-replace' : 'aask aask-local', role: 'group' },
    title,
    risk,
    h('p', null, t('account.remove.local.wallet')),
    replacement ? null : h('p', null, t('account.remove.local.drafts')),
    h('label', null, ack, h('span', null, t('account.remove.local.ack'))),
    h('div', { class: 'aask-actions' }, backup, h('span', { class: 'abtns' }, drop, stop)),
  );
  const sync = (next: Account) => {
    const name = tellApart(next.author, accounts());
    const heading = t(replacement ? 'account.replace.title' : 'account.remove.local.title', {
      name,
    });
    if (heading === title.textContent) return;
    title.textContent = heading;
    el.setAttribute('aria-label', heading);
    risk.textContent = t(replacement ? 'account.replace.risk' : 'account.remove.local', { name });
  };
  const update = () => {
    clearTimeout(timer);
    const left = Math.max(0, deadline - performance.now());
    const seconds = Math.ceil(left / 1000);
    drop.disabled = seconds > 0 || !ack.checked;
    drop.textContent = seconds
      ? t(replacement ? 'account.replace.wait' : 'account.remove.local.wait', { seconds })
      : t(replacement ? 'account.replace' : 'account.remove');
    if (seconds) timer = setTimeout(update, left - (seconds - 1) * 1000);
  };
  ack.addEventListener('change', update);
  sync(account);
  update();
  return {
    el,
    sync,
    focus: () => stop.focus(),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      ack.removeEventListener('change', update);
      el.remove();
    },
  };
}
