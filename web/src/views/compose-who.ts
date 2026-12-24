// Who is posting, at the left of the composer's bar: the active account as a button that switches accounts. A
// read-only account says so here, before anything is typed. Signed out, Post stays in its place drawn off and one line
// under the bar says that posting needs a sign-in, with Sign in; what is written stays (owner, 2026-11-29).

import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { learnPerson } from '../shared/people.ts';
import { openMenu } from '../wm/menus.ts';
import { useAccount } from './account-switch.ts';
import { ability, readOnlyLine } from './can.ts';
import { avatar, displayName, saidName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { tellApart } from './tell-apart.ts';

export type Who = {
  /** The account button (empty when signed out). */
  readonly el: HTMLElement;
  /** Under the bar: why a signed-out reader or a public-key account cannot write here, with the way to the accounts. */
  readonly why: HTMLElement;
  dispose(): void;
};

export function createWho(
  env: ViewEnv,
  changed: () => void,
  verb: 'post' | 'reply' | 'message' = 'post',
): Who {
  const readOnly = readOnlyLine(env, `readonly.${verb}`);
  const out = readOnlyLine(env, `signedout.${verb}`, 'bar.signedOut');
  out.dataset.f = 'signed-out';
  const why = h('div', { class: 'cwhy' }, readOnly, out);
  const el: HTMLElement = h('button', { class: 'cwho' });
  el.addEventListener('click', () => {
    const a = env.engine.accounts.get();
    openMenu(env.layer, el, [
      ...a.accounts.map((x) => ({
        label: `${x.author.pubkey === a.active ? '✓ ' : ''}${tellApart(
          x.author,
          a.accounts.map((y) => y.author),
        )}`,
        run: () => void useAccount(env.engine, env.layer, x.author.pubkey),
      })),
      { label: t('view.account'), run: () => env.open('account') },
    ]);
  });
  let signature = '';
  const draw = (): void => {
    const a = env.engine.accounts.get();
    const me = a.accounts.find((x) => x.author.pubkey === a.active);
    const can = ability(env.engine);
    el.hidden = can === 'signed-out';
    readOnly.hidden = can !== 'read-only';
    out.hidden = can !== 'signed-out';
    why.hidden = readOnly.hidden && out.hidden;
    el.title = t('compose.as', { name: me ? saidName(me.author) : '' });
    if (me) learnPerson(me.author);
    const next = JSON.stringify([me?.author.pubkey, can]);
    if (next !== signature)
      replaceChildren(
        el,
        me
          ? [avatar(me.author, 'av sm'), h('span', { class: 'clip' }, displayName(me.author))]
          : null,
        can === 'read-only' || can === 'locked'
          ? h(
              'span',
              { class: 'badge warn' },
              t(can === 'locked' ? 'account.signer.locked' : 'account.signer.none'),
            )
          : null,
      );
    if (me && next === signature) {
      const name = el.querySelector('.clip');
      if (name) replaceChildren(name, displayName(me.author));
    }
    signature = next;
    changed();
  };
  const offs = [env.engine.accounts.subscribe(draw), env.engine.info.subscribe(draw)];
  draw();
  return { el, why, dispose: () => offs.forEach((off) => off()) };
}
