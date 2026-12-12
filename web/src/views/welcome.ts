// The Welcome tab (owner, 2026-12-12 Post 231358: 「ウェルカムページが欲しくて、misskeyみたいなのがいいです」). Inspired by
// Misskey's landing page, not copied from it: a card that says what lava89 is, with real notes rising slowly behind
// it (welcome-drift.ts), the ways in, and three short cards on what newcomers otherwise find late: tiles they split,
// tab search (Post 231559: search is good but little used) and the nine workspaces. A visitor finds it in front in
// workspace 1 (presets.ts); anyone can open it again from New tab or tab search. It is an ordinary tab: × closes it.
// Spec: docs/interface-specs.md, WL1; look: docs/design.md, Welcome.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { ViewEnv } from './registry.ts';
import { mountDrift } from './welcome-drift.ts';

const button = (cls: string, label: Key, onclick: () => void, f?: string): HTMLButtonElement =>
  h('button', { class: cls, type: 'button', onclick, ...(f ? { 'data-f': f } : {}) }, t(label));

/** One of the three cards: a small drawing made of boxes, a name, one sentence, and at most one action. */
const card = (id: string, figure: HTMLElement, action?: HTMLButtonElement): HTMLElement =>
  h(
    'section',
    { class: `wl-card wl-card-${id}` },
    figure,
    h('h3', null, t(`welcome.${id}.t` as Key)),
    h('p', null, t(`welcome.${id}.b` as Key)),
    action ?? null,
  );

/** Two tiles, the right one just split off, with a tab on its way: the gesture the Tiles card names. */
const tilesFigure = (): HTMLElement =>
  h(
    'div',
    { class: 'wl-fig wl-fig-tiles', 'aria-hidden': 'true' },
    h('span', { class: 'wl-tile' }),
    h('span', { class: 'wl-tile wl-tile-new' }),
    h('span', { class: 'wl-tab' }),
  );
const searchFigure = (): HTMLElement =>
  h(
    'div',
    { class: 'wl-fig wl-fig-search', 'aria-hidden': 'true' },
    h('kbd', null, 'O'),
    h('span', { class: 'wl-field' }),
    h('span', { class: 'wl-line' }),
    h('span', { class: 'wl-line short' }),
  );
const spacesFigure = (): HTMLElement =>
  h(
    'div',
    { class: 'wl-fig wl-fig-spaces', 'aria-hidden': 'true' },
    ['1', '2', '3', '…', '9'].map((n, i) => h('span', { class: i === 0 ? 'on' : '' }, n)),
  );

export function mountWelcome(el: HTMLElement, env: ViewEnv): () => void {
  const drift = mountDrift(env);
  // Accounts already open in the workspace comes forward, on the way the button named; otherwise one opens here.
  const toAccounts = (f: string): void =>
    env.go ? env.go('account', f) : env.open('account', undefined, { from: el });
  const create = button('btn primary', 'welcome.create', () => toAccounts('create'));
  const signIn = button('btn', 'welcome.signIn', () => toAccounts('extension'));
  const ways = h(
    'div',
    { class: 'wl-ways' },
    create,
    signIn,
    button('btn wl-look', 'welcome.look', () => env.open('global')),
  );
  // Hidden while signed in, for a plain reason: the reader already has an account, and Accounts stays in the bar.
  const signedIn = (): void => {
    const me = Boolean(env.engine.me());
    create.hidden = signIn.hidden = me;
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
    ways,
  );
  const cards = h(
    'div',
    { class: 'wl-cards' },
    card(
      'tiles',
      tilesFigure(),
      button('btn', 'welcome.tiles.go', () =>
        env.open('docs', { page: 'guide-workspace' }, { from: el }),
      ),
    ),
    card(
      'search',
      searchFigure(),
      env.search ? button('btn', 'welcome.search.go', () => env.search?.()) : undefined,
    ),
    card('spaces', spacesFigure()),
  );
  const foot = h(
    'p',
    { class: 'wl-foot' },
    h(
      'button',
      {
        class: 'wl-docs',
        type: 'button',
        onclick: () => env.open('docs', undefined, { from: el }),
      },
      t('welcome.docs'),
    ),
    h('span', { class: 'muted' }, t('welcome.licence')),
  );
  el.classList.add('welcome');
  const page = h('div', { class: 'wl-page' }, hero, cards, foot);
  el.replaceChildren(h('div', { class: 'wl-scroll' }, drift.el, page));
  env.setTitle(t('view.welcome'));
  return () => {
    offAccounts();
    drift.dispose();
  };
}
