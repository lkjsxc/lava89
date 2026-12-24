// The ways to sign in. Each gives its status under the control that started it.
// A typed key leaves the field when sent. Engine errors never echo the input.
import type { Action, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { encryptedImport } from './account-import.ts';
import { canKey, creatingAccount, markCreated } from './account-key.ts';
import { mountSignerPairing } from './account-pairing.ts';
import { canVault } from './account-vault.ts';
import type { ViewEnv } from './registry.ts';
import { signerCancel } from './send-state.ts';

type Way = 'extension' | 'key' | 'create';

/** What a failure of one way is called. A remote signer's refusal is not an extension's. */
const failure = (way: Way, remote: boolean, code: Failure['code'] | undefined): Key => {
  if (code === 'signer-refused') return remote ? 'account.fail.remote' : 'account.fail.refused';
  if (code === 'cancelled') return 'signer.cancelledSignIn';
  if (code === 'signer-missing') return remote ? 'account.fail.remote' : 'account.fail.missing';
  if (code === 'rejected' && way === 'key') return 'account.fail.rejected';
  if (code === 'too-large') return 'account.fail.full';
  return `error.${code ?? 'internal'}` as Key;
};

/** The ways in, as parts the Login tab lays out (`login.ts`). */
export type SignInWays = {
  extension: HTMLElement;
  create: HTMLElement;
  /** The status lines under the extension and create buttons. */
  said: { extension: HTMLElement; create: HTMLElement };
  key: HTMLElement;
  pairing: HTMLElement;
  sync(): void;
  dispose(): void;
};

export function mountAdd(env: ViewEnv): SignInWays {
  let disposed = false;
  // Each way says what it waits for, and what happened, right under its own control (design.md, accounts).
  const said: Record<Way, HTMLElement> = {
    extension: h('div', { class: 'asaid' }),
    key: h('div', { class: 'asaid' }),
    create: h('div', { class: 'asaid' }),
  };
  let busy = false;
  let extensionRun: AbortController | undefined;
  const say = (way: Way, text: string, failed = false): void => {
    for (const el of Object.values(said)) {
      el.textContent = '';
      el.className = 'asaid';
      el.removeAttribute('role');
    }
    said[way].replaceChildren(h('span', { 'aria-live': 'polite' }, text));
    if (!text) said[way].replaceChildren();
    said[way].className = failed ? 'asaid error' : 'asaid muted';
    if (failed) said[way].setAttribute('role', 'alert');
  };
  const cancelExtension = (show = true): void => {
    const current = extensionRun;
    if (!current) return;
    extensionRun = undefined;
    current.abort();
    if (disposed) return;
    sync();
    if (show) say('extension', t('signer.cancelledSignIn'));
  };
  const runExtension = async (): Promise<void> => {
    if (busy || extensionRun) return;
    const current = new AbortController();
    extensionRun = current;
    sync();
    say('extension', '');
    const r = await env.engine.act(
      { a: 'account.add', how: 'extension' },
      {
        signerSignal: current.signal,
        signerWait(stage) {
          if (disposed || extensionRun !== current) return;
          say(
            'extension',
            stage === 'finding'
              ? t('signer.finding')
              : stage === 'approval'
                ? t('signer.approveSignIn')
                : '',
          );
          if (stage === 'approval')
            said.extension.append(signerCancel('account.cancel', () => cancelExtension()));
        },
      },
    );
    if (disposed || extensionRun !== current) return;
    extensionRun = undefined;
    sync();
    if (r.ok || r.error?.code === 'account-replacement') say('extension', '');
    else
      say(
        'extension',
        t(failure('extension', false, r.error?.code)),
        r.error?.code !== 'cancelled',
      );
  };
  const run = async (way: Way, action: Action, waiting: Key, remote = false): Promise<void> => {
    if (busy) return;
    cancelExtension(false);
    const from = document.activeElement as HTMLElement | null;
    busy = true;
    sync();
    say(way, t(waiting));
    creatingAccount(way === 'create');
    const r = await env.engine.act(action);
    creatingAccount(false);
    busy = false;
    if (r.ok && way === 'create') markCreated(env.engine.me());
    if (disposed) return;
    sync();
    // The control that was pressed was off while it waited: the keyboard goes back to it.
    if (from?.isConnected && document.activeElement === document.body)
      from.focus({ preventScroll: true });
    if (!r.ok && r.error?.code !== 'account-replacement')
      return say(way, t(failure(way, remote, r.error?.code)), true);
    say(way, '');
    // The engine has already said who is signed in: a created account's key is shown at once.
  };

  const extension = h(
    'button',
    {
      class: 'btn primary',
      'data-f': 'extension',
      onclick: () => void runExtension(),
    },
    t('account.add.extension'),
  );
  const field = h('input', {
    type: 'password',
    name: 'lava89-key',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    'data-1p-ignore': true,
    'data-lpignore': 'true',
    placeholder: t('account.add.key'),
    'aria-label': t('account.add.keyLabel'),
    oninput: () => {
      field.removeAttribute('aria-invalid');
      sync();
    },
  });
  const submit = h(
    'button',
    { class: 'btn', type: 'submit', 'data-f': 'key' },
    t('account.add.submit'),
  );
  const form = h(
    'form',
    {
      class: 'addrow',
      autocomplete: 'off',
      onsubmit: (e) => {
        e.preventDefault();
        const key = field.value.trim();
        field.value = ''; // sent once, kept nowhere
        if (!key) return;
        if (canVault(env.engine) && /^ncryptsec1/i.test(key)) {
          cancelExtension(false);
          say('extension', '');
          form.hidden = true;
          said.key.textContent = '';
          imported.start(key);
          sync();
          return;
        }
        const remote = key.startsWith('bunker://');
        void run(
          'key',
          { a: 'account.add', how: 'key', key },
          remote ? 'account.busy.remote' : 'account.busy.key',
          remote,
        );
      },
    },
    field,
    submit,
  );
  const imported = encryptedImport(env, () => {
    form.hidden = false;
    sync();
    if (env.visible.get() && !document.hidden && field.isConnected) field.focus();
  });
  const create = h(
    'button',
    {
      class: 'btn primary',
      'data-f': 'create',
      onclick: () => void run('create', { a: 'account.add', how: 'create' }, 'account.busy.key'),
    },
    t('account.add.create'),
  );
  // The key field is shown with the other ways in, never behind a disclosure (owner, 2026-11-29).
  const keyRow = h('div', { class: 'away' }, form, imported.el, said.key);
  const pairing = mountSignerPairing(env, () => {
    cancelExtension(false);
    say('extension', '');
  });
  function sync(): void {
    extension.disabled = busy || extensionRun !== undefined;
    create.disabled = field.disabled = busy;
    submit.disabled = busy || !field.value.trim();
    // An engine that cannot show a key afterwards is not asked to make one.
    create.hidden = !canKey(env);
    imported.sync();
    pairing.sync(busy || imported.active());
  }
  sync();
  return {
    extension,
    create,
    said: { extension: said.extension, create: said.create },
    key: keyRow,
    pairing: pairing.el,
    sync,
    dispose() {
      disposed = true;
      cancelExtension(false);
      field.value = '';
      imported.dispose();
      pairing.dispose();
    },
  };
}
