// Who reposted, on demand. Reading needs no account. The repost count and the "reposted by" line open the same
// list under whichever control was pressed.
import type { ReposterRow } from '../engine/activity-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { type Child, h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { actControls } from './act-controls.ts';
import { createActivityPages } from './activity-pages.ts';
import { faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentTime } from './their-home.ts';

const PAGE = 20;

export type Reposters = {
  /** The repost count as the list's button (created once, its text follows the row), under `host`; none when nothing is counted. */
  count(host: HTMLElement, text: string): HTMLButtonElement | null;
  /** The words of the "reposted by" line as the list's button, under `host`. */
  line(host: HTMLElement, ...words: Child[]): HTMLButtonElement;
};

/** Newest first, one row per person: the pages are kept by offset and a person on two pages shows once. */
export function mergePeople(pages: ReadonlyMap<number, readonly ReposterRow[]>): ReposterRow[] {
  const people = new Map<string, ReposterRow>();
  for (const offset of [...pages.keys()].sort((a, b) => a - b))
    for (const person of pages.get(offset) ?? [])
      if (!people.has(person.key)) people.set(person.key, person);
  return [...people.values()];
}

function personView(person: ReposterRow, env: ViewEnv, refresh: (id: string) => void): HTMLElement {
  const moment = { actor: person.author, at: person.at };
  return h(
    'div',
    { class: 'repost-person' },
    faceButton(person.author, env, 'av sm'),
    nameButton(person.author, env, 'name quiet'),
    momentTime(moment, env, { className: 'repost-at faint' }),
    actControls(person.act, env, { refresh, moment }),
  );
}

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
        people.map((p) => personView(p, env, paging.refresh)),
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
  let counter: HTMLButtonElement | undefined;
  return {
    count(host, text) {
      if (!text) return null;
      counter ??= bind(h('button', { class: 'repost-count', type: 'button' }, h('span')), host);
      const label = counter.firstElementChild;
      if (label && label.textContent !== text) label.textContent = text;
      return counter;
    },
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
/** The note's list, made once per action row: its count and the "reposted by" line are its two doors. */
export function repostersOf(actions: HTMLElement, row: NoteRow, env: ViewEnv): Reposters | null {
  if (!doors.has(actions)) doors.set(actions, createReposters(row, env));
  return doors.get(actions) ?? null;
}
