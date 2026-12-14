// The Accounts tab's head and its empty state. Signing in is the Login tab's (owner Post 258300: Login and Account
// are separate tabs); this tab is the accounts already on this device, which one is in use, and what each can do.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { ViewEnv } from './registry.ts';

/** Brings the workspace's Login tab forward (or opens one), with the keyboard on its first way in. */
export const openLogin = (env: ViewEnv, from?: HTMLElement, focus = 'extension'): void =>
  env.go ? env.go('login', focus) : env.open('login', undefined, { from });

export function accountHead(env: ViewEnv): {
  head: HTMLElement;
  empty: HTMLElement;
  sync(count: number): void;
} {
  const add: HTMLButtonElement = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'add', onclick: () => openLogin(env, add) },
    t('account.addAnother'),
  );
  const signIn: HTMLButtonElement = h(
    'button',
    {
      class: 'btn primary',
      type: 'button',
      'data-f': 'login',
      onclick: () => openLogin(env, signIn),
    },
    t('bar.signedOut'),
  );
  const note = h('p', { class: 'muted acct-note' }, t('account.note'));
  const head = h(
    'header',
    { class: 'acct-head' },
    h('div', { class: 'acct-line' }, h('h2', { class: 'acct-title' }, t('account.title')), add),
    note,
  );
  const empty = h('div', { class: 'acct-empty' }, h('p', null, t('account.empty')), signIn);
  return {
    head,
    empty,
    sync(count) {
      // Hidden for a plain reason: with no account there is nothing to add another to, nor anything in use.
      add.hidden = note.hidden = count === 0;
      empty.hidden = count > 0;
    },
  };
}
