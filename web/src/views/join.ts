// The Create account tab: one calm page, four short steps (owner, 2026-12-02). Only the first is needed; the
// rest appear once the key exists and never block each other. Signing, storage and the vault are the account
// view's own: this page only asks the engine for the same actions.
import type { Pubkey } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { canKey, creatingAccount, joiningAccount } from './account-key.ts';
import { protectBox } from './account-protect.ts';
import { rawKeyPart } from './account-raw-key.ts';
import { type AccountBox, canVault } from './account-vault.ts';
import { createImageField } from './profile-edit-image.ts';
import type { ViewEnv } from './registry.ts';

export function mountJoin(el: HTMLElement, env: ViewEnv): () => void {
  let disposed = false;
  let pubkey: Pubkey | undefined;
  let raw: AccountBox | undefined;
  let protect: AccountBox | undefined;
  const say = h('div', { class: 'asaid', role: 'status' });
  const step = (title: string, hint?: string, ...rest: (Node | string)[]) =>
    h(
      'section',
      { class: 'jstep' },
      h('h3', null, title),
      hint ? h('p', { class: 'muted' }, hint) : null,
      ...rest,
    );
  const make = h(
    'button',
    {
      class: 'btn primary',
      'data-f': 'join-make',
      onclick: () => void create(),
    },
    t('join.make'),
  );
  const rest = h('div', { class: 'jrest', hidden: true });
  const saved = h('div', { class: 'asaid muted', role: 'status' });
  const iSaved = h(
    'button',
    {
      class: 'btn',
      'data-f': 'join-saved',
      onclick: () => {
        iSaved.disabled = true;
        saved.textContent = t('join.saved');
      },
    },
    t('account.key.saved'),
  );
  const keyHost = h('div');
  const nameInput = h('input', {
    type: 'text',
    maxlength: 100,
    autocomplete: 'off',
    'data-f': 'join-name',
    'aria-label': t('pedit.name'),
    placeholder: t('pedit.name'),
  });
  const picture = createImageField(env, {
    field: 'picture',
    label: 'pedit.picture',
    value: '',
    saved: '',
    changed: () => {},
  });
  const profileSaid = h('div', { class: 'asaid muted', role: 'status' });
  const saveProfile = h(
    'button',
    {
      class: 'btn',
      'data-f': 'join-profile',
      onclick: () => {
        const name = nameInput.value.trim();
        if (!pubkey || (!name && !picture.value().trim())) return;
        saveProfile.disabled = true;
        const as = pubkey;
        void env.engine
          .act({
            a: 'profile.save',
            as,
            profile: { name, about: '', picture: picture.value().trim() || undefined },
          })
          .then((r) => {
            if (disposed) return;
            saveProfile.disabled = false;
            profileSaid.className = r.ok ? 'asaid muted' : 'asaid error';
            profileSaid.textContent = t(r.ok ? 'join.name.done' : 'join.name.failed');
          });
      },
    },
    t('join.name.save'),
  );
  const passHost = h('div', { hidden: true });
  const passOpen = h(
    'button',
    {
      class: 'amore',
      'data-f': 'join-password',
      'aria-expanded': false,
      onclick: () => {
        if (!pubkey || !canVault(env.engine)) return;
        if (protect) return closePass();
        protect = protectBox(
          env,
          pubkey,
          closePass,
          () => {},
          () => closePass(),
        );
        passHost.replaceChildren(protect.el);
        passHost.hidden = false;
        passOpen.setAttribute('aria-expanded', 'true');
        protect.focus?.();
      },
    },
    t('account.copy.open'),
  );
  function closePass(): void {
    protect?.dispose();
    protect = undefined;
    passHost.replaceChildren();
    passHost.hidden = true;
    passOpen.setAttribute('aria-expanded', 'false');
  }
  async function create(): Promise<void> {
    make.disabled = true;
    say.className = 'asaid muted';
    say.textContent = t('account.busy.key');
    creatingAccount(true);
    joiningAccount(true);
    const r = await env.engine.act({ a: 'account.add', how: 'create' });
    creatingAccount(false);
    joiningAccount(false);
    if (disposed) return;
    if (!r.ok) {
      make.disabled = false;
      say.className = 'asaid error';
      say.textContent = t(`error.${r.error?.code ?? 'internal'}` as 'error.internal');
      return;
    }
    saveViewState(env.instance, { made: env.engine.me() });
    begin(env.engine.me());
  }
  function begin(made: Pubkey): void {
    pubkey = made;
    say.textContent = t('join.ready');
    make.hidden = have.hidden = true;
    raw = rawKeyPart(env, pubkey, () => {});
    keyHost.replaceChildren(h('div', { class: 'kwarn' }, t('account.raw.warn')), raw.el);
    passOpen.hidden = !canVault(env.engine);
    rest.hidden = false;
  }
  const what = h(
    'button',
    { class: 'amore', 'data-f': 'join-what', onclick: () => env.open('docs', { page: 'keys' }) },
    t('join.what'),
  );
  const have = h(
    'button',
    { class: 'amore', 'data-f': 'join-have', onclick: () => env.open('account') },
    t('join.have'),
  );
  make.disabled = !canKey(env);
  rest.append(
    step(t('join.s2'), undefined, keyHost, h('div', { class: 'krow' }, iSaved), saved),
    step(
      t('join.s3'),
      t('join.s3.hint'),
      h('div', { class: 'krow' }, nameInput),
      picture.el,
      h('div', { class: 'krow' }, saveProfile),
      profileSaid,
    ),
    step(t('join.s4'), t('join.s4.hint'), passOpen, passHost),
    h(
      'div',
      { class: 'krow' },
      h(
        'button',
        {
          class: 'btn primary',
          'data-f': 'join-go',
          onclick: () => env.open('home'),
        },
        t('join.ready.go'),
      ),
    ),
  );
  // The layout changes when the new account signs in; the page comes back where it was.
  const made = loadViewState<{ made?: Pubkey }>(env.instance).made;
  if (made && env.engine.accounts.get().accounts.some((a) => a.author.pubkey === made)) begin(made);
  el.classList.add('pad', 'acctv');
  el.tabIndex = -1;
  el.replaceChildren(
    h(
      'div',
      { class: 'aadd jjoin' },
      h('p', { class: 'muted' }, t('join.lead'), ' ', what),
      step(t('join.s1'), undefined, h('div', { class: 'krow' }, make, have), say),
      rest,
    ),
  );
  return () => {
    disposed = true;
    raw?.dispose();
    closePass();
    picture.dispose();
    nameInput.value = '';
  };
}
