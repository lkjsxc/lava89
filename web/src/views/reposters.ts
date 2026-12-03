// Who reposted, on demand. The repost count and the "reposted by" line are two doors to one list that opens right
// under whichever of them was pressed. Closed it costs nothing; opening watches the reposters once with a finite
// refresh (fetch:true) and More pages the retained list (fetch:false). Closing, scrolling the note away or removing
// it releases every watch of this note, as Who reacted does (reactors.ts). Reading it needs no account.
import type { ReposterRow } from '../engine/activity-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { fullTime, relativeTime } from '../shared/format.ts';
import { type Child, h, replaceChildren } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { actControls } from './act-controls.ts';
import { faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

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
  return h(
    'div',
    { class: 'repost-person' },
    faceButton(person.author, env, 'av sm'),
    nameButton(person.author, env, 'name quiet'),
    h(
      'span',
      { class: 'repost-at faint', title: fullTime(person.at) },
      relativeTime(person.at, Date.now(), getLang()),
    ),
    actControls(person.act, env, 'row', refresh),
  );
}

export function createReposters(row: NoteRow, env: ViewEnv): Reposters | null {
  const activity = env.engine.activity;
  // An engine without the activity channel cannot answer, so there is nothing to open.
  if (!activity) return null;
  const pages = new Map<number, readonly ReposterRow[]>();
  const releases = new Set<() => void>();
  const triggers = new Map<HTMLButtonElement, HTMLElement>();
  let open = false;
  let pending = false;
  let next: number | null = null;
  let tail = 0;
  let observer: IntersectionObserver | undefined;
  const panel = h('div', {
    class: 'repost-panel',
    id: `rpp-${row.id.slice(0, 12)}`,
    hidden: true,
    'data-state': 'loading',
  });
  const releaseAll = (): void => {
    for (const release of [...releases]) release();
    releases.clear();
    pending = false;
  };
  const draw = (): void => {
    const people = mergePeople(pages);
    panel.dataset.state = pending ? 'loading' : people.length ? 'ready' : 'empty';
    replaceChildren(panel, [
      people.map((p) => personView(p, env, refresh)),
      pending ? h('div', { class: 'repost-note muted' }, t('reposters.loading')) : null,
      !pending && !people.length
        ? h('div', { class: 'repost-note muted' }, t('reposters.none'))
        : null,
      !pending && next !== null
        ? h(
            'button',
            {
              class: 'btn repost-more',
              onclick: (e) => (e.stopPropagation(), load(next ?? 0, false)),
            },
            t('reposters.more'),
          )
        : null,
    ]);
  };
  const load = (offset: number, fetch: boolean, paintPending = true): void => {
    const me = env.engine.me();
    let release: (() => void) | undefined;
    let settled = false;
    const query = { kind: 'reposters', id: row.id, offset, limit: PAGE, fetch } as const;
    release = activity.watch({ ...query, ...(me ? { account: me } : {}) }, (out) => {
      if (!open) return;
      // A settled page replaces the provisional one at the same offset.
      pages.set(
        offset,
        out.rows.filter((r): r is ReposterRow => r.kind === 'reposters'),
      );
      if (offset >= tail) [tail, next] = [offset, out.next];
      if (!out.pending) {
        settled = true;
        if (release) releases.delete(release);
      }
      pending = releases.size > 0;
      draw();
    });
    if (!settled) releases.add(release);
    pending = releases.size > 0;
    if (paintPending) draw();
  };
  const refresh = (id: string): void => {
    if (!open) return;
    for (const [offset, people] of pages)
      if (people.some((person) => person.act?.id === id)) load(offset, false, false);
  };
  const paint = (): void => {
    const title = t(open ? 'reposters.hide' : 'reposters.show');
    for (const trigger of triggers.keys()) {
      trigger.setAttribute('aria-expanded', String(open));
      trigger.setAttribute('aria-label', title);
      trigger.title = title;
      trigger.classList.toggle('on', open);
    }
  };
  const show = (on: boolean, from: HTMLElement): void => {
    open = on;
    panel.hidden = !on;
    observer?.disconnect();
    observer = undefined;
    paint();
    if (!on) {
      releaseAll();
      pages.clear();
      [next, tail] = [null, 0];
      panel.remove();
      return;
    }
    from.after(panel);
    load(0, true);
    // Scrolled away: stop waiting. Back in view with nothing drawn, ask again from the cache alone.
    if (typeof IntersectionObserver === 'undefined') return;
    observer = new IntersectionObserver((entries) => {
      const seen = entries.at(-1)?.isIntersecting;
      if (seen === false) releaseAll();
      else if (seen && open && !releases.size && !pages.size) load(0, false);
    });
    observer.observe(panel);
  };
  const bind = (trigger: HTMLButtonElement, host: HTMLElement): HTMLButtonElement => {
    triggers.set(trigger, host);
    trigger.setAttribute('aria-controls', panel.id);
    trigger.onclick = (e) => {
      e.stopPropagation();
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
