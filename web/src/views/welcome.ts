// The Welcome tab (owner, 2026-12-12 Post 231358: 「ウェルカムページが欲しくて、misskeyみたいなのがいいです」). A visitor
// starts with it alone in workspace 1 at every screen size (presets.ts; Posts 235477, 244309); anyone can open it again
// from New tab or tab search. It is an ordinary tab: × closes it. What it says, and which things it holds, were chosen and
// written by Gemini (Post 235477: 「内容もgeminiに考えさせてほしい」; Web Task, Neon, 2026-12-12): a plain tagline
// (Post 235492), the two ways in, three timelines to read without an account, and cards on Nostr and on keys; a third leads into the guide (Post 437190).
// No notes move on it any more (Post 235504). Spec: docs/interface-welcome.md (WL1); look: docs/design.md, Welcome.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { LKJSXC } from '../wm/presets.ts';
import { openLogin } from './account-head.ts';
import type { ViewEnv } from './registry.ts';
import { homeTitle } from './their-home.ts';

/** fiatjaf, who created Nostr: the key behind the NIP-05 address _@fiatjaf.com, read from fiatjaf.com's
 * /.well-known/nostr.json on 2026-12-12 (owner, Post 235477: 「fiatjafのタイムラインを開く」). */
export const FIATJAF = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d';

const button = (cls: string, label: Key, onclick: () => void): HTMLButtonElement =>
  h('button', { class: cls, type: 'button', onclick }, t(label));

/** One of the cards: a name, a sentence or two, a button that opens the Documentation at its page, and another
 * button where the card has a tab to go with it (the keys card's Login: owner Post 258418). */
const card = (
  id: string,
  page: string,
  env: ViewEnv,
  from: HTMLElement,
  also?: HTMLElement,
): HTMLElement =>
  h(
    'section',
    { class: 'wl-card' },
    h('h3', null, t(`welcome.${id}.t` as Key)),
    h('p', null, t(`welcome.${id}.b` as Key)),
    h(
      'div',
      { class: 'wl-card-go' },
      button('btn', `welcome.${id}.go` as Key, () => env.open('docs', { page }, { from })),
      also ?? null,
    ),
  );

export function mountWelcome(el: HTMLElement, env: ViewEnv): () => void {
  // Login already open in the workspace comes forward, on the way the button named; otherwise one opens here.
  const create = button('btn primary', 'welcome.create', () => openLogin(env, el, 'create'));
  const signIn = button('btn', 'welcome.signIn', () => openLogin(env, el));
  const login = button('btn', 'welcome.keys.login', () => openLogin(env, el));
  // Someone's timeline is their Home: the notes of the people they follow. Each opens as a new tab right after this
  // one, as any tab opened from another does (opener.ts).
  const theirs = (pubkey: string, name: string) => () =>
    env.open('their-home', { pubkey, title: homeTitle(name) }, { from: el });
  const readHead = h('h3', { class: 'wl-read-t' }, t('welcome.read'));
  const read = h(
    'div',
    { class: 'wl-read' },
    readHead,
    h(
      'div',
      { class: 'wl-tls' },
      button('btn', 'welcome.tl.lkjsxc', theirs(LKJSXC, 'lkjsxc')),
      button('btn', 'welcome.tl.fiatjaf', theirs(FIATJAF, 'fiatjaf')),
      button('btn', 'welcome.tl.global', () => env.open('global', undefined, { from: el })),
    ),
  );
  // Hidden while signed in, for a plain reason: the reader already has an account (Accounts stays in the bar), and
  // "Read without signing in" would no longer be true. The three timelines stay, and so does the keys card's Login,
  // which adds another account.
  const signedIn = (): void => {
    const me = Boolean(env.engine.me());
    create.hidden = signIn.hidden = readHead.hidden = me;
  };
  signedIn();
  const offAccounts = env.engine.accounts.subscribe(signedIn);
  const hero = h(
    'section',
    { class: 'wl-hero' },
    h(
      'div',
      { class: 'wl-mark' },
      h('img', { class: 'wl-icon', src: '/icon.svg', alt: '', width: 48, height: 48 }),
      h('h2', { class: 'wl-name' }, 'lava89'),
    ),
    h('p', { class: 'wl-tag' }, t('welcome.tagline')),
    h('p', { class: 'wl-lead' }, t('welcome.lead')),
    h('div', { class: 'wl-ways' }, create, signIn),
    read,
  );
  const cards = h(
    'div',
    { class: 'wl-cards' },
    card('nostr', 'nostr-what', env, el),
    card('keys', 'keys', env, el, login),
    card('guide', 'guide-workspace', env, el),
  );
  // Documentation and Settings (language, theme) as plain links: a visitor starts on this tab alone (presets.ts).
  const link = (kind: 'docs' | 'settings', label: Key): HTMLButtonElement =>
    button('wl-docs', label, () => env.open(kind, undefined, { from: el }));
  const foot = h(
    'p',
    { class: 'wl-foot' },
    link('docs', 'welcome.docs'),
    link('settings', 'view.settings'),
    h('span', { class: 'muted' }, t('welcome.licence')),
  );
  el.classList.add('welcome');
  el.replaceChildren(h('div', { class: 'wl-page' }, hero, cards, foot));
  env.setTitle(t('view.welcome'));
  return offAccounts;
}
