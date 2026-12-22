// One person in Who reacted and reposted, drawn the same in both lists, one line each (owner Post 353268): what they did
// (the repost icon or their emoji, on every line: owner Post 353282), a face, a quiet name, ×count, the act's own controls
// and, at the right end, the short time (the full time stays the tooltip, which a finger cannot read). A press anywhere
// else on the line is the name's: who.css stretches the name button over it.
import type { ReposterRow } from '../engine/activity-types.ts';
import type { ActRef, Author, Millis } from '../engine/protocol.ts';
import { fullTime } from '../shared/format.ts';
import { type Child, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { actControls } from './act-controls.ts';
import { faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentTime } from './their-home.ts';

type Actor = {
  readonly author: Author;
  readonly at: Millis;
  readonly count?: number;
  readonly act?: ActRef;
};

function actorView(
  mark: HTMLElement,
  a: Actor,
  env: ViewEnv,
  refresh: (id: string) => void,
): HTMLElement {
  const moment = { actor: a.author, at: a.at };
  return h(
    'div',
    { class: 'ractor', title: fullTime(a.at) },
    mark,
    h(
      'div',
      { class: 'rperson' },
      faceButton(a.author, env, 'av xs'),
      nameButton(a.author, env, 'name quiet'),
      a.count && a.count > 1 ? h('span', { class: 'faint' }, `×${a.count}`) : null,
      actControls(a.act, env, { refresh, moment }),
      momentTime(moment, env, { className: 'ractor-at faint' }),
    ),
  );
}

/** People who did the same thing, each line under its own mark. The keyboard stops at the first mark only: the others
 * open the same emoji. */
export function actGroup(
  people: readonly Actor[],
  mark: (focusable: boolean) => Child,
  env: ViewEnv,
  refresh: (id: string) => void,
  kind = '',
): HTMLElement {
  return h(
    'div',
    { class: `rgroup${kind}` },
    people.map((a, i) => actorView(h('div', { class: 'rgmark' }, mark(i === 0)), a, env, refresh)),
  );
}

/** Newest first, one row per person: the pages are kept by offset and a person on two pages shows once. */
export function mergePeople(pages: ReadonlyMap<number, readonly ReposterRow[]>): ReposterRow[] {
  const people = new Map<string, ReposterRow>();
  for (const offset of [...pages.keys()].sort((a, b) => a - b))
    for (const person of pages.get(offset) ?? [])
      if (!people.has(person.key)) people.set(person.key, person);
  return [...people.values()];
}

/** The reposters, the repost icon where a reaction has its emoji. */
export function repostGroup(
  people: readonly ReposterRow[],
  env: ViewEnv,
  refresh: (id: string) => void,
): HTMLElement {
  const mark = (): HTMLElement =>
    h(
      'span',
      { role: 'img', 'aria-label': t('reposters.mark'), title: t('reposters.mark') },
      icon('repost'),
    );
  return actGroup(people, mark, env, refresh, ' reposts');
}
