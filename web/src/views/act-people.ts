// One person in Who reacted and reposted, drawn the same in both lists: a face, a quiet name, ×count, the short time
// (the full time stays the tooltip, which a finger cannot read) and the act's own controls.
import type { ReposterRow } from '../engine/activity-types.ts';
import type { ActRef, Author, Millis } from '../engine/protocol.ts';
import { fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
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

export function actorView(a: Actor, env: ViewEnv, refresh: (id: string) => void): HTMLElement {
  const moment = { actor: a.author, at: a.at };
  return h(
    'span',
    { class: 'ractor', title: fullTime(a.at) },
    faceButton(a.author, env, 'av xs'),
    nameButton(a.author, env, 'name quiet'),
    a.count && a.count > 1 ? h('span', { class: 'faint' }, `×${a.count}`) : null,
    momentTime(moment, env, { className: 'ractor-at faint' }),
    actControls(a.act, env, { refresh, moment }),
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

/** The reposters as one group, its mark the repost icon where a reaction group has its emoji. */
export function repostGroup(
  people: readonly ReposterRow[],
  env: ViewEnv,
  refresh: (id: string) => void,
): HTMLElement {
  return h(
    'div',
    { class: 'rgroup reposts' },
    h(
      'div',
      {
        class: 'rgmark',
        role: 'img',
        'aria-label': t('reposters.mark'),
        title: t('reposters.mark'),
      },
      icon('repost'),
    ),
    h(
      'div',
      { class: 'ractors' },
      people.map((p) => actorView(p, env, refresh)),
    ),
  );
}
