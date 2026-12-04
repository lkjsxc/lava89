// Old messages (NIP-04): a read-only room list. The engine serves it only for an explicit archive request
// (protocol 26), with zero unread; nothing here writes, replies, marks seen or searches.
import type { Account, DmConversation, DmSnapshot } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createDmListRows, dmPeers } from './dm-list-rows.ts';
import { dmEnd, dmNames, dmPeople } from './dm-parts.ts';
import { dmSubscription } from './dm-subscription.ts';
import { dmVisible, mountDmSurface } from './dm-surface.ts';
import { how } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** The protocol that serves `engine.dm.open({archive: true})`. */
export const OLD_MESSAGES_SINCE = 26;

export const oldMessagesNote = (): HTMLElement =>
  h('div', { class: 'dm-oldnote faint', role: 'note' }, t('dm.old.note'));

export function mountOldMessages(el: HTMLElement, env: ViewEnv): () => void {
  return mountDmSurface(el, env, (account) => mountList(el, env, account));
}
function mountList(el: HTMLElement, env: ViewEnv, account: Account): () => void {
  let snapshot: DmSnapshot | undefined,
    older = false,
    stopped = false;
  let subscription: ReturnType<typeof dmSubscription> | undefined;
  const end = h('div');
  const others = (c: DmConversation) => dmPeers(c, account.author.pubkey);
  const rooms = (): readonly DmConversation[] =>
    (snapshot?.conversations ?? []).filter((c) => others(c).length > 0);
  const choose = (c: DmConversation, event?: MouseEvent): void => {
    const people = dmPeople(snapshot, account);
    env.open(
      'old-message',
      { conversation: c.key, participants: others(c), title: dmNames(others(c), people) },
      event ? how(event) : undefined,
    );
  };
  const rows = createDmListRows(env, account.author.pubkey, choose);
  function draw(): void {
    if (stopped) return;
    const shown = rooms();
    rows.draw(shown, dmPeople(snapshot, account), 'archive');
    end.replaceChildren(dmEnd(snapshot, shown.length, older, open, true, true));
    queueMicrotask(more);
  }
  const open = (): void => {
    subscription?.close();
    snapshot = undefined;
    older = false;
    draw();
    subscription = dmSubscription(
      env,
      { account: account.author.pubkey, archive: true },
      (value) => {
        snapshot = value;
        older = false;
        draw();
      },
    );
  };
  // One further bounded page at a time, only while the end of the list is near.
  const more = (): void => {
    if (
      stopped ||
      older ||
      !subscription ||
      !dmVisible(env) ||
      !snapshot?.more ||
      snapshot.phase !== 'live' ||
      snapshot.conversations.length >= 200 ||
      el.scrollHeight - el.scrollTop - el.clientHeight > 160
    )
      return;
    older = true;
    draw();
    subscription.more();
  };
  el.classList.add('chans');
  el.replaceChildren(h('div', { class: 'fslot' }, oldMessagesNote()), rows.el, end);
  el.addEventListener('scroll', more, { passive: true });
  const off = env.visible.subscribe(more);
  open();
  return () => {
    stopped = true;
    off();
    el.removeEventListener('scroll', more);
    subscription?.close();
    snapshot = undefined;
    rows.dispose();
  };
}
