// The top bar: the name (a menu of the tabs about lava89 itself: Settings, Stats, Docs), the workspace chips, and at the right the
// composer and the account. Signed out, the account is one button that opens the sign-in tab; signed in, it is the
// active account's face and a menu of what is the reader's own: their profile, the other accounts to switch to,
// and the Accounts tab. Everything else is reached from the name. The relay count shows only when asked for.

import type { Engine } from '../engine/client.ts';
import { createDmWatch } from '../engine/dm-watch.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { requestInstall, runningInstalled } from '../shared/install-app.ts';
import { keyCaps } from '../shared/keys.ts';
import type { SettingsStore } from '../shared/settings.ts';
import { subscribeDrawingSettings } from '../shared/settings.ts';
import { ALL_RELAYS } from '../shared/tab-link.ts';
import { buildText } from '../views/about-facts.ts';
import { useAccount } from '../views/account-switch.ts';
import { lockedAccount } from '../views/account-vault.ts';
import { avatar, plainName } from '../views/parts.ts';
import { tellApart } from '../views/tell-apart.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { bindTabGrab } from '../wm/tab-drag.ts';
import { mountOfflineLine } from './offline-line.ts';

export type TopBar = { render(): void; dispose(): void };
export function createTopBar(
  bar: HTMLElement,
  o: {
    engine: Engine;
    settings: SettingsStore;
    spaces: HTMLElement;
    layer: HTMLElement;
    search(at: HTMLElement): void;
    newTab(): void;
    grabNewTab(e: PointerEvent, activate: () => void): void;
    open(kind: string, state?: object): void;
  },
): TopBar {
  const dm = createDmWatch(o.engine, o.settings);
  const allRelays = (): void => o.open('stats', ALL_RELAYS);
  const relays = h('button', { class: 'relays muted', onclick: allRelays });
  const account: HTMLElement = h('button', { class: 'acct' });
  const pages = (...kinds: ('account' | 'login' | 'settings' | 'stats' | 'docs')[]) =>
    kinds.map((kind) => ({ label: t(`view.${kind}`), run: () => o.open(kind) }));
  const brand: HTMLElement = h(
    'button',
    { class: 'brand', 'aria-label': 'lava89' },
    h('span', { class: 'brand-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'brand-name' }, 'lava89'),
  );
  brand.addEventListener('click', () =>
    openMenu(o.layer, brand, [
      ...pages('settings', 'stats', 'docs'),
      ...(runningInstalled()
        ? []
        : [{ label: t('install.app'), run: () => void requestInstall() }]),
      // Which lava89 this is, read without opening anything; the press goes to the whole of it in Settings.
      {
        label: t('about.menu'),
        sub: buildText(),
        sep: true,
        run: () => o.open('settings', { at: 'about' }),
      },
    ]),
  );
  account.addEventListener('click', () => {
    const a = o.engine.accounts.get();
    if (!a.active) return o.open('login');
    const me = a.accounts.find((x) => x.author.pubkey === a.active);
    const others = a.accounts.filter((x) => x.author.pubkey !== a.active);
    openMenu(
      o.layer,
      account,
      [
        ...(lockedAccount(o.engine, me)
          ? [{ label: t('account.unlock'), run: () => o.open('account', { unlock: a.active }) }]
          : []),
        ...(me
          ? [
              {
                label: tellApart(
                  me.author,
                  a.accounts.map((y) => y.author),
                ),
                sub: t('view.profile'),
                lead: avatar(me.author, 'av'),
                run: () =>
                  o.open('profile', { pubkey: me.author.pubkey, title: plainName(me.author) }),
              },
            ]
          : []),
        ...(dm.unread.get() > 0
          ? [
              {
                label: t('view.messages'),
                lead: h('span', { class: 'cnew' }, dm.unread.get()),
                run: () => o.open('messages'),
              },
            ]
          : []),
        ...others.map((x, i) => ({
          label: `${tellApart(
            x.author,
            a.accounts.map((y) => y.author),
          )}${x.signer === 'none' ? ` (${t('account.signer.none')})` : ''}`,
          lead: avatar(x.author, 'av sm'),
          sep: i === 0,
          run: () => void useAccount(o.engine, o.layer, x.author.pubkey),
        })),
        { ...pages('account')[0], sep: true } as MenuItem,
        { label: t('account.addAnother'), run: () => o.open('login') },
      ],
      { end: true },
    );
  });
  const name = h('span', { class: 'brand-slot' }, brand);
  const gap = h('span', { class: 'grow' });
  const offline = mountOfflineLine(name, gap, o.layer, o.engine, allRelays);
  let faceSig = '';
  const render = (): void => {
    offline.render();
    const a = o.engine.accounts.get();
    const me = a.accounts.find((x) => x.author.pubkey === a.active);
    const s = o.engine.status.get();
    relays.hidden = !o.settings.get().showRelayCount;
    relays.textContent = t('bar.relays', { n: s.connected, all: s.wanted });
    relays.title = t('bar.relays.title');
    // Signed in, the face is there from the first frame (the account is remembered), also before its name is.
    const face = me?.author ?? (a.active ? { pubkey: a.active, npub: '', name: '' } : undefined);
    account.className = face ? 'acct' : 'acct out';
    account.title = me ? plainName(me.author) : t(face ? 'bar.account' : 'bar.signedOut');
    account.setAttribute('aria-label', t(face ? 'bar.account' : 'bar.signedOut'));
    const locked = lockedAccount(o.engine, me);
    const nextFace = JSON.stringify([
      face?.pubkey,
      !!face,
      me?.signer === 'none',
      locked,
      dm.unread.get(),
    ]);
    if (nextFace !== faceSig)
      replaceChildren(
        account,
        face ? avatar(face, 'av sm') : t('bar.signedOut'),
        dm.unread.get() > 0
          ? h('span', {
              class: 'dm-dot',
              'aria-label': t('bar.unreadMessages', { n: dm.unread.get() }),
              role: 'status',
            })
          : null,
        locked
          ? h('span', { class: 'ro locked', title: t('account.signer.locked') }, icon('lock'))
          : me?.signer === 'none'
            ? h('span', { class: 'ro', title: t('error.read-only') })
            : null,
      );
    faceSig = nextFace;
    search.title = `${t('tabs.search')} (${keyCaps('tabSearch')[0]})`;
    search.setAttribute('aria-label', t('tabs.search'));
    const newTitle = `${t('tab.new')}${keyCaps('tabNew')[0] ? ` (${keyCaps('tabNew')[0]})` : ''}`;
    newTab.title = newTitle;
    newTab.setAttribute('aria-label', t('tab.new'));
    compose.hidden = !a.active; // a visitor cannot post: the bar offers the way in instead
    compose.title = t('view.compose');
    compose.setAttribute('aria-label', t('view.compose'));
  };
  const search = h(
    'button',
    {
      class: 'icon',
      'data-tab-search': '',
      onclick: () => o.search(search),
      onpointerdown: (e) => e.preventDefault(),
    },
    icon('search'),
  );
  // Opens New tab in the focused tile, the way the key does; the tile's own "..." menu has it too.
  const newTab = h('button', { class: 'icon' }, icon('plus'));
  bindTabGrab(newTab, o.grabNewTab, o.newTab);
  const compose = h('button', { class: 'icon', onclick: () => o.open('compose') }, icon('pen'));
  bar.replaceChildren(name, o.spaces, gap, relays, newTab, search, compose, account);
  const offs = [
    dm.unread.subscribe(render),
    o.engine.accounts.subscribe(render),
    o.engine.info.subscribe(render),
    o.engine.status.subscribe(render),
    subscribeDrawingSettings(o.settings, render),
  ];
  render();
  return {
    render,
    dispose: () => {
      offline.dispose();
      dm.dispose();
      offs.forEach((off) => off());
    },
  };
}
