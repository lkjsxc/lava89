// The Login tab (owner Post 258300, 2026-12-14: Login and Account are separate tabs, Login designed fresh). It is the
// one place to sign in or make an account: a short head, then "I have an account" with every real way in (a browser
// extension, a key or signer address, a signer app), then "New to Nostr" with Create. The key field is never behind a
// disclosure (owner, 2026-11-29). Spec: docs/interface-login.md; look: docs/design.md, Signed out, and accounts.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { mountAdd } from './account-add.ts';
import { avatar } from './avatars.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** One way in: what it is called, one line on what it needs, then its controls and its status line. */
const way = (title: Key, line: Key, ...controls: (HTMLElement | null)[]): HTMLElement =>
  h(
    'div',
    { class: 'lg-way' },
    h('h4', null, t(title)),
    h('p', { class: 'muted' }, t(line)),
    ...controls,
  );

export function mountLogin(el: HTMLElement, env: ViewEnv): () => void {
  const ways = mountAdd(env);
  // Hidden with its controls until the engine offers pairing (account-pairing.ts; login.css, :has).
  const pairing = way('login.pair', 'login.pair.b', ways.pairing);
  const have = h(
    'section',
    { class: 'lg-card lg-have', 'aria-labelledby': `${env.instance}-have` },
    h('h3', { id: `${env.instance}-have` }, t('login.have')),
    way('login.extension', 'login.extension.b', ways.extension, ways.said.extension),
    way('login.key', 'login.key.b', ways.key),
    pairing,
  );
  const fresh = h(
    'section',
    { class: 'lg-card lg-new', 'aria-labelledby': `${env.instance}-new` },
    h('h3', { id: `${env.instance}-new` }, t('login.new')),
    h('p', null, t('login.new.b')),
    ways.create,
    ways.said.create,
  );
  // Signed in, the head says as whom, so a sign-in here plainly adds an account beside it.
  const who = h('p', { class: 'lg-who' });
  const manage: HTMLButtonElement = h(
    'button',
    {
      class: 'lnk',
      type: 'button',
      onclick: () =>
        env.go ? env.go('account') : env.open('account', undefined, { from: manage }),
    },
    t('login.manage'),
  );
  const keys: HTMLButtonElement = h(
    'button',
    {
      class: 'lnk',
      type: 'button',
      onclick: () => env.open('docs', { page: 'keys' }, { from: keys }),
    },
    t('login.howKeys'),
  );
  const head = h(
    'header',
    { class: 'lg-head' },
    h('img', { class: 'lg-icon', src: '/icon.svg', alt: '', width: 40, height: 40 }),
    h('h2', { class: 'lg-title' }, t('login.title')),
    h('p', { class: 'lg-lead' }, t('login.lead')),
    who,
  );
  let known = new Set(env.engine.accounts.get().accounts.map((a) => a.author.pubkey));
  const sync = (): void => {
    const all = env.engine.accounts.get();
    const me = all.accounts.find((a) => a.author.pubkey === all.active);
    who.hidden = !me;
    if (me)
      who.replaceChildren(
        avatar(me.author, 'av xs'),
        h('span', null, t('login.signedInAs', { name: plainName(me.author) })),
        manage,
      );
    ways.sync();
    // An account that this tab just added is in use now: Accounts shows it (and a new key's backup), and this tab
    // has done its work. The visitor's layout is replaced as a whole on sign-in (main.ts), so this is the reader's.
    const added = all.accounts.find((a) => !known.has(a.author.pubkey));
    known = new Set(all.accounts.map((a) => a.author.pubkey));
    if (added && added.author.pubkey === all.active && known.size > 1 && env.visible.get()) {
      env.go?.('account');
      env.close();
    }
  };
  el.classList.add('login');
  el.replaceChildren(
    h(
      'div',
      { class: 'lg-page' },
      head,
      h('div', { class: 'lg-cards' }, have, fresh),
      h('p', { class: 'lg-foot' }, keys),
    ),
  );
  // A key that is already here with its own local key asks to replace it; that confirm box lives on the account's
  // card, so a sign-in from this tab brings Accounts forward to answer it (account.ts, offerReplacement).
  const replacement = env.engine.signerAuth?.replacement;
  const offered = (): void => {
    if (replacement?.get() && env.visible.get())
      env.go ? env.go('account') : env.open('account', undefined, { from: manage });
  };
  env.setTitle(t('view.login'));
  sync();
  const offs = [
    env.engine.accounts.subscribe(sync),
    env.engine.info.subscribe(sync),
    replacement?.subscribe(offered),
  ];
  return () => {
    offs.forEach((off) => off?.());
    ways.dispose();
  };
}
