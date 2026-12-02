// Old messages (NIP-04): a read-only room list. The engine serves it only for an explicit archive request
// (protocol 26), with zero unread; nothing here writes, replies, marks seen or searches.
import type { Account, DmConversation, DmSnapshot } from '../engine/protocol.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { dmEnd, dmFaces, dmNames, dmPeople } from './dm-parts.ts';
import { dmSubscription } from './dm-subscription.ts';
import { dmVisible, mountDmSurface } from './dm-surface.ts';
import { type Keyed, reconcile } from './lists.ts';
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
  const list = h('div', { class: 'list' }),
    end = h('div');
  const cache: Keyed = new Map(); // <=200 conversation rows
  const others = (c: DmConversation) =>
    c.participants.filter((key) => key !== account.author.pubkey);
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
  const render = (conversation: DmConversation): HTMLElement => {
    const peers = others(conversation),
      people = dmPeople(snapshot, account);
    const row = h(
      'div',
      { class: 'chan', tabindex: 0, role: 'link', 'data-f': 'open' },
      dmFaces(peers.slice(0, 1), people),
      h(
        'div',
        { class: 'pmain' },
        h(
          'div',
          { class: 'name clip' },
          dmNames(peers, people),
          peers.length > 1
            ? h(
                'span',
                { class: 'faint dm-count' },
                t('dm.people', { n: conversation.participants.length }),
              )
            : null,
        ),
        h(
          'div',
          { class: 'muted clip' },
          conversation.last.author === account.author.pubkey
            ? t('dm.you', { text: conversation.last.text })
            : conversation.last.text,
        ),
      ),
      h(
        'div',
        { class: 'cside' },
        h(
          'time',
          { title: fullTime(conversation.last.at) },
          noteTime(conversation.last.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
      ),
    );
    row.addEventListener('click', (event) => choose(conversation, event));
    row.addEventListener('auxclick', (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      choose(conversation, event);
    });
    row.addEventListener('keydown', (event) => {
      if (event.target === row && !event.isComposing && event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) choose(conversation);
      }
    });
    return row;
  };
  let signature = '';
  function draw(): void {
    if (stopped) return;
    const next = JSON.stringify([...dmPeople(snapshot, account).values()]);
    if (next !== signature) {
      signature = next;
      cache.clear();
    }
    reconcile(list, cache, rooms(), render);
    end.replaceChildren(dmEnd(snapshot, rooms().length, older, open, true, true));
    queueMicrotask(more);
  }
  const open = (): void => {
    subscription?.close();
    snapshot = undefined;
    older = false;
    cache.clear();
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
  el.replaceChildren(h('div', { class: 'fslot' }, oldMessagesNote()), list, end);
  el.addEventListener('scroll', more, { passive: true });
  const off = env.visible.subscribe(more);
  open();
  return () => {
    stopped = true;
    off();
    el.removeEventListener('scroll', more);
    subscription?.close();
    cache.clear();
    snapshot = undefined;
    list.replaceChildren();
  };
}
