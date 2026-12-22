import type { AppletEvent } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { ability, failureText } from '../views/can.ts';
import { plainName, toast } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';

export type Publication = Pick<AppletEvent, 'kind' | 'content' | 'tags'>;
type Answer = { ok: boolean; value?: string; error?: string };

export function confirmAppletPost(
  env: ViewEnv,
  name: string,
  event: Publication,
  respond: (answer: Answer) => void,
  publisher?: string,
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
  const title = t('napplet.askPost', { name });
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
      .then((answer) => {
        // A whole follow list that leaves people out is refused; the reader hears it, not only the napplet.
        if (!answer.ok && event.kind === 3)
          toast(env.layer, failureText(answer.error, 'fail.what.publish'));
        respond({ ok: answer.ok, value: answer.id, error: answer.error?.code });
      })
      .catch(() => respond({ ok: false, error: 'internal' }));
  };
  const dismiss = h(
    'button',
    { type: 'button', class: 'btn', onclick: cancel },
    t('napplet.cancel'),
  );
  dialog.append(
    h('h2', null, title),
    ...(publisher ? [h('p', { class: 'muted' }, t('napplet.author', { author: publisher }))] : []),
    h(
      'p',
      { class: 'muted' },
      t('napplet.postAs', { account: author ? plainName(author) : pubkey, kind: event.kind }),
    ),
    h('pre', { class: 'applet-confirm-content' }, event.content),
    event.tags.length
      ? h('pre', { class: 'applet-confirm-content' }, JSON.stringify(event.tags))
      : h('div'),
    h(
      'div',
      { class: 'install-actions' },
      dismiss,
      h('button', { type: 'button', class: 'btn primary', onclick: publish }, t('napplet.post')),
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
