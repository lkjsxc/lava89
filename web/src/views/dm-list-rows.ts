import type { Author, DmConversation } from '../engine/protocol.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { dmFaces, dmNames } from './dm-parts.ts';
import { type Keyed, reconcile } from './lists.ts';
import type { ViewEnv } from './registry.ts';

type ListMode = 'inbox' | 'search' | 'archive';
export const dmPeers = (room: DmConversation, owner: string): string[] =>
  room.participants.filter((key) => key !== owner);

export function createDmListRows(
  env: ViewEnv,
  owner: string,
  choose: (conversation: DmConversation, event?: MouseEvent) => void,
) {
  const el = h('div', { class: 'list' });
  const cache: Keyed = new Map(); // At most the 200 rooms in this account's current list.
  let signature = '';
  let relative = env.settings.get().relativeTime;
  const timeText = (at: number) => noteTime(at, Date.now(), { relative, lang: getLang() });
  const off = env.settings.subscribe((settings) => {
    if (relative === settings.relativeTime) return;
    relative = settings.relativeTime;
    for (const clock of el.querySelectorAll<HTMLElement>('time[data-at]'))
      clock.textContent = timeText(Number(clock.dataset.at));
  });
  const render = (
    conversation: DmConversation,
    people: ReadonlyMap<string, Author>,
    mode: ListMode,
  ): HTMLElement => {
    const peers = dmPeers(conversation, owner);
    const recent = conversation.recentAuthors ?? [conversation.last.author];
    const faces =
      mode === 'archive'
        ? peers.slice(0, 1)
        : [...new Set([...recent, ...peers])]
            .filter((key) => peers.includes(key))
            .slice(0, peers.length > 1 ? 2 : 1);
    const unread = mode === 'archive' ? 0 : conversation.unread;
    const row = h(
      'div',
      {
        class: unread ? 'chan unread' : 'chan',
        tabindex: 0,
        role: mode === 'search' ? 'button' : 'link',
        'data-f': 'open',
      },
      dmFaces(faces, people, mode === 'inbox' ? env : undefined),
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
          conversation.last.author === owner
            ? t('dm.you', { text: conversation.last.text })
            : conversation.last.text,
        ),
      ),
      h(
        'div',
        { class: 'cside' },
        h(
          'time',
          { title: fullTime(conversation.last.at), 'data-at': conversation.last.at },
          timeText(conversation.last.at),
        ),
        unread
          ? h('span', { class: 'cnew', 'aria-label': t('dm.unread', { n: unread }) }, unread)
          : null,
      ),
    );
    row.addEventListener('click', (event) => {
      if (!(event.target as Element).closest('button')) choose(conversation, event);
    });
    row.addEventListener('auxclick', (event) => {
      if (event.button === 1 && !(event.target as Element).closest('button')) {
        event.preventDefault();
        choose(conversation, event);
      }
    });
    row.addEventListener('keydown', (event) => {
      if (
        event.target === row &&
        !event.isComposing &&
        (event.key === 'Enter' || (mode === 'search' && event.key === ' '))
      ) {
        event.preventDefault();
        if (!event.repeat) choose(conversation);
      }
    });
    return row;
  };
  return {
    el,
    draw(rooms: readonly DmConversation[], people: ReadonlyMap<string, Author>, mode: ListMode) {
      const next = JSON.stringify([mode, ...people.values()]);
      if (next !== signature) cache.clear();
      signature = next;
      reconcile(el, cache, rooms, (room) => render(room, people, mode));
    },
    dispose() {
      off();
      cache.clear();
      el.replaceChildren();
    },
  };
}
