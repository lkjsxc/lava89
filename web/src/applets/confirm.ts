import type { AppletEvent } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { ability } from '../views/can.ts';
import { plainName } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';

export type Publication = Pick<AppletEvent, 'kind' | 'content' | 'tags'>;
type Answer = { ok: boolean; value?: string; error?: string };

export function confirmAppletPost(
  env: ViewEnv,
  name: string,
  event: Publication,
  respond: (answer: Answer) => void,
): () => void {
  const { engine } = env;
  const pubkey = engine.me();
  const why = ability(engine);
  if (why !== 'ok') {
    respond({ ok: false, error: why });
    return () => {};
  }
  const author = engine.accounts
    .get()
    .accounts.find((entry) => entry.author.pubkey === pubkey)?.author;
  const before = document.activeElement;
  const title = t('applet.askPost', { name });
  const dialog = h('dialog', { class: 'install-sheet applet-confirm', 'aria-label': title });
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    dialog.close();
    dialog.remove();
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  const cancel = (): void => {
    if (closed) return;
    close();
    respond({ ok: false, error: 'cancelled' });
  };
  const publish = (): void => {
    if (closed) return;
    close();
    if (engine.me() !== pubkey || ability(engine) !== 'ok') {
      respond({ ok: false, error: 'account-changed' });
      return;
    }
    void engine
      .act({ a: 'publish', as: pubkey, what: { k: 'applet', ...event } })
      .then((answer) => respond({ ok: answer.ok, value: answer.id, error: answer.error?.code }))
      .catch(() => respond({ ok: false, error: 'internal' }));
  };
  const dismiss = h(
    'button',
    { type: 'button', class: 'btn', onclick: cancel },
    t('applet.cancel'),
  );
  dialog.append(
    h('h2', null, title),
    h(
      'p',
      { class: 'muted' },
      t('applet.postAs', { account: author ? plainName(author) : pubkey, kind: event.kind }),
    ),
    h('pre', { class: 'applet-confirm-content' }, event.content),
    event.tags.length
      ? h('pre', { class: 'applet-confirm-content' }, JSON.stringify(event.tags))
      : h('div'),
    h(
      'div',
      { class: 'install-actions' },
      dismiss,
      h('button', { type: 'button', class: 'btn primary', onclick: publish }, t('applet.post')),
    ),
  );
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    cancel();
  });
  env.layer.append(dialog);
  dialog.showModal();
  dismiss.focus();
  return cancel;
}

export function confirmAppletRemoval(env: ViewEnv, name: string, remove: () => void): () => void {
  const title = t('applet.askRemove', { name });
  const dialog = h('dialog', { class: 'install-sheet', 'aria-label': title });
  const before = document.activeElement;
  const close = (): void => {
    dialog.close();
    dialog.remove();
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  const cancel = h('button', { class: 'btn', type: 'button', onclick: close }, t('applet.cancel'));
  dialog.append(
    h('h2', null, title),
    h(
      'div',
      { class: 'install-actions' },
      cancel,
      h(
        'button',
        {
          class: 'btn danger',
          type: 'button',
          onclick: () => {
            close();
            remove();
          },
        },
        t('applet.remove'),
      ),
    ),
  );
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  env.layer.append(dialog);
  dialog.showModal();
  cancel.focus();
  return close;
}
