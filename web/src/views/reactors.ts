// Who reacted and reposted, on demand (owner Post 346460: reposters seen the way reactions are). One disclosure at
// the start of the chip row opens one panel: the reposters as a group under the repost mark, then one group per
// reaction. Each list pages its own retained answer; collapsed, nothing is watched.
import type { ReactorRow } from '../engine/activity-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actorView, mergePeople, repostGroup } from './act-people.ts';
import { createActivityPages } from './activity-pages.ts';
import { emojiImg, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const PAGE = 40;
const PEOPLE = 20;
export type Ends = {
  readonly first: HTMLElement;
  readonly last: HTMLElement;
  /** The row's latest counts: what the disclosure names and which lists it opens. */
  sync(row: NoteRow): void;
};

/** Pages are kept by offset and merged newest first, one group per reaction (a custom emoji includes its picture). */
export function mergeGroups(pages: ReadonlyMap<number, readonly ReactorRow[]>): ReactorRow[] {
  const groups = new Map<string, ReactorRow>();
  for (const offset of [...pages.keys()].sort((a, b) => a - b))
    for (const row of pages.get(offset) ?? []) {
      const old = groups.get(row.key);
      groups.set(row.key, { ...row, actors: [...(old?.actors ?? []), ...row.actors] });
    }
  return [...groups.values()];
}
function groupView(group: ReactorRow, env: ViewEnv, refresh: (id: string) => void): HTMLElement {
  const { emoji } = group;
  return h(
    'div',
    { class: 'rgroup' },
    h(
      'div',
      { class: 'rgmark' },
      emoji.url && emoji.emoji.startsWith(':')
        ? emojiImg(emoji.emoji, emoji.url, true, emoji)
        : unicodeEmoji(reactionLabel(emoji.emoji), true),
    ),
    h(
      'div',
      { class: 'ractors' },
      group.actors.map((a) => actorView(a, env, refresh)),
    ),
  );
}

type Part = { groups: HTMLElement[]; pending: boolean; more?: (() => void) | undefined };
const idle = (): Part => ({ groups: [], pending: false });
const names = (row: NoteRow): { show: Key; hide: Key } =>
  row.counts.reposts > 0 && row.reactions.length
    ? { show: 'people.show', hide: 'people.hide' }
    : row.counts.reposts > 0
      ? { show: 'reposters.show', hide: 'reposters.hide' }
      : { show: 'reactors.show', hide: 'reactors.hide' };

export function createReactors(row: NoteRow, env: ViewEnv): Ends | null {
  const activity = env.engine.activity;
  // An engine without the activity channel cannot answer a reactor request, so it has nothing to open.
  if (!activity) return null;
  let current = row;
  const panel = h('div', { class: 'rpanel', id: `rp-${row.id.slice(0, 12)}`, hidden: true });
  const toggle = h(
    'button',
    { class: 'reactors-toggle', 'aria-expanded': false, 'aria-controls': panel.id },
    icon('unfold'),
  );
  let shown = false;
  let reposts = idle();
  let reactions = idle();
  const paint = (): void => {
    const pending = reposts.pending || reactions.pending;
    const groups = [...reposts.groups, ...reactions.groups];
    const more = [reposts.more, reactions.more].filter((m) => m !== undefined);
    replaceChildren(panel, [
      groups,
      pending ? h('div', { class: 'rnote muted' }, t('reactors.loading')) : null,
      !pending && !groups.length ? h('div', { class: 'rnote muted' }, t('people.none')) : null,
      more.length
        ? h(
            'button',
            { class: 'btn rmore', onclick: (e) => (e.stopPropagation(), more.forEach((m) => m())) },
            t('people.more'),
          )
        : null,
    ]);
  };
  const reposters = createActivityPages({
    activity,
    me: env.engine.me,
    id: row.id,
    kind: 'reposters',
    limit: PEOPLE,
    hasAct: (person, id) => person.act?.id === id,
    draw(pages, pending, more): void {
      const people = mergePeople(pages);
      reposts = {
        groups: people.length ? [repostGroup(people, env, reposters.refresh)] : [],
        pending,
        more,
      };
      paint();
    },
  });
  const reactors = createActivityPages({
    activity,
    me: env.engine.me,
    id: row.id,
    kind: 'reactors',
    limit: PAGE,
    hasAct: (group, id) => group.actors.some((actor) => actor.act?.id === id),
    draw(pages, pending, more): void {
      reactions = {
        groups: mergeGroups(pages).map((g) => groupView(g, env, reactors.refresh)),
        pending,
        more,
      };
      paint();
    },
  });
  const label = (): void => {
    toggle.setAttribute('aria-expanded', String(shown));
    toggle.title = t(shown ? names(current).hide : names(current).show);
    toggle.setAttribute('aria-label', toggle.title);
    toggle.classList.toggle('on', shown);
    // Without reaction chips beside it the fold mark alone says nothing, so it says whose list it opens.
    const words = current.reactions.length ? '' : t('reposters.short');
    let text = toggle.querySelector('span');
    if (words && !text) toggle.append((text = h('span')));
    if (text && text.textContent !== words) text.textContent = words;
    if (!words) text?.remove();
    toggle.classList.toggle('labeled', Boolean(words));
  };
  const show = (on: boolean): void => {
    shown = on;
    panel.hidden = !on;
    reposts = idle();
    reactions = idle();
    // Only what the note counts is asked for: a note without reposts starts no reposter watch.
    if (on && current.counts.reposts > 0) reposters.open(toggle);
    else reposters.close();
    if (on && current.reactions.length) reactors.open(toggle);
    else reactors.close();
    if (on) paint();
    label();
  };
  toggle.onclick = (e) => (e.stopPropagation(), show(!shown));
  label();
  return {
    first: toggle,
    last: panel,
    sync(next) {
      current = next;
      label();
    },
  };
}
