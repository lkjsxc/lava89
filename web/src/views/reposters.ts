// Who reposted, from the "reposted by" line of a repost row: the line's words open the reposters right under it,
// drawn as the repost group of Who reacted and reposted (reactors.ts), which the chip row's disclosure opens.
// Reading needs no account.
import type { NoteRow } from '../engine/protocol.ts';
import { type Child, h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { mergePeople, repostGroup } from './act-people.ts';
import { createActivityPages } from './activity-pages.ts';
import type { ViewEnv } from './registry.ts';

export { mergePeople } from './act-people.ts';

const PAGE = 10; // as reactors.ts

/** The reposts a drawn note names in its "reposted by" line, which opens the reposters itself. In a thread what a
 * note answers is in view, and a repost says nothing about the conversation, so there it has no line. */
export const repostLineOf = (row: NoteRow): NoteRow['repostedBy'] =>
  (row.act && row.actOn) || row.thread ? undefined : row.repostedBy;

export type Reposters = {
  /** The words of the "reposted by" line as the list's button, under `host`. */
  line(host: HTMLElement, ...words: Child[]): HTMLButtonElement;
};

export function createReposters(row: NoteRow, env: ViewEnv): Reposters | null {
  const activity = env.engine.activity;
  // An engine without the activity channel cannot answer, so there is nothing to open.
  if (!activity) return null;
  const triggers = new Map<HTMLButtonElement, HTMLElement>();
  const panel = h('div', {
    class: 'repost-panel',
    id: `rpp-${row.id.slice(0, 12)}`,
    hidden: true,
    'data-state': 'loading',
  });
  const paging = createActivityPages({
    activity,
    me: env.engine.me,
    id: row.id,
    kind: 'reposters',
    limit: PAGE,
    hasAct: (person, id) => person.act?.id === id,
    draw(pages, pending, more): void {
      const people = mergePeople(pages);
      panel.dataset.state = pending ? 'loading' : people.length ? 'ready' : 'empty';
      replaceChildren(panel, [
        people.length ? repostGroup(people, env, paging.refresh) : null,
        pending ? h('div', { class: 'repost-note muted' }, t('reposters.loading')) : null,
        !pending && !people.length
          ? h('div', { class: 'repost-note muted' }, t('reposters.none'))
          : null,
        more
          ? h(
              'button',
              { class: 'btn repost-more', onclick: (e) => (e.stopPropagation(), more()) },
              t('reposters.more'),
            )
          : null,
      ]);
    },
  });
  const paint = (): void => {
    const open = paging.isOpen();
    const title = t(open ? 'reposters.hide' : 'reposters.show');
    for (const trigger of triggers.keys()) {
      trigger.setAttribute('aria-expanded', String(open));
      trigger.setAttribute('aria-label', title);
      trigger.title = title;
      trigger.classList.toggle('on', open);
    }
  };
  const show = (on: boolean, from: HTMLElement): void => {
    panel.hidden = !on;
    if (on) {
      from.after(panel);
      paging.open(panel);
    } else {
      paging.close();
      panel.remove();
    }
    paint();
  };
  const bind = (trigger: HTMLButtonElement, host: HTMLElement): HTMLButtonElement => {
    triggers.set(trigger, host);
    trigger.setAttribute('aria-controls', panel.id);
    trigger.onclick = (e) => {
      e.stopPropagation();
      const open = paging.isOpen();
      // Opened from the other door: the list moves under this one instead of closing.
      if (open && panel.previousElementSibling !== host) host.after(panel);
      else show(!open, host);
    };
    paint();
    return trigger;
  };
  return {
    line(host, ...words) {
      const button = h(
        'button',
        { class: 'rdid repost-line', type: 'button' },
        words,
        icon('unfold'),
      );
      return bind(button, host);
    },
  };
}

const doors = new WeakMap<HTMLElement, Reposters | null>();
/** The note's list from its "reposted by" line, made once per action row. */
export function repostersOf(actions: HTMLElement, row: NoteRow, env: ViewEnv): Reposters | null {
  if (!doors.has(actions)) doors.set(actions, createReposters(row, env));
  return doors.get(actions) ?? null;
}
