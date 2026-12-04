// Who reacted, on demand. The disclosure groups the actors by reaction and pages the retained list.
import type { ReactorRow } from '../engine/activity-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { fullTime } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actControls } from './act-controls.ts';
import { createActivityPages } from './activity-pages.ts';
import { emojiImg, faceButton, nameButton, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentTime } from './their-home.ts';

const PAGE = 40;
export type Ends = { readonly first: HTMLElement; readonly last: HTMLElement };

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
      group.actors.map((a) => {
        const moment = { actor: a.author, at: a.at };
        return h(
          'span',
          { class: 'ractor', title: fullTime(a.at) },
          faceButton(a.author, env, 'av xs'),
          nameButton(a.author, env, 'name quiet'),
          a.count > 1 ? h('span', { class: 'faint' }, `×${a.count}`) : null,
          // The full time is a tooltip a finger cannot read; the short one is in view.
          momentTime(moment, env, { className: 'ractor-at faint' }),
          actControls(a.act, env, { refresh, moment }),
        );
      }),
    ),
  );
}

export function createReactors(row: NoteRow, env: ViewEnv): Ends | null {
  const activity = env.engine.activity;
  // An engine without the activity channel cannot answer a reactor request, so it has nothing to open.
  if (!activity) return null;
  const panel = h('div', { class: 'rpanel', id: `rp-${row.id.slice(0, 12)}`, hidden: true });
  const toggle = h(
    'button',
    { class: 'reactors-toggle', 'aria-expanded': false, 'aria-controls': panel.id },
    icon('unfold'),
  );
  const paging = createActivityPages({
    activity,
    me: env.engine.me,
    id: row.id,
    kind: 'reactors',
    limit: PAGE,
    hasAct: (group, id) => group.actors.some((actor) => actor.act?.id === id),
    draw(pages, pending, more): void {
      const groups = mergeGroups(pages);
      replaceChildren(panel, [
        groups.map((g) => groupView(g, env, paging.refresh)),
        pending ? h('div', { class: 'rnote muted' }, t('reactors.loading')) : null,
        !pending && !groups.length ? h('div', { class: 'rnote muted' }, t('reactors.none')) : null,
        more
          ? h(
              'button',
              { class: 'btn rmore', onclick: (e) => (e.stopPropagation(), more()) },
              t('reactors.more'),
            )
          : null,
      ]);
    },
  });
  const show = (on: boolean): void => {
    toggle.setAttribute('aria-expanded', String(on));
    toggle.title = t(on ? 'reactors.hide' : 'reactors.show');
    toggle.setAttribute('aria-label', toggle.title);
    toggle.classList.toggle('on', on);
    panel.hidden = !on;
    if (on) paging.open(toggle);
    else paging.close();
  };
  toggle.title = t('reactors.show');
  toggle.setAttribute('aria-label', toggle.title);
  toggle.onclick = (e) => (e.stopPropagation(), show(!paging.isOpen()));
  return { first: toggle, last: panel };
}
