// One person in a follow pack's tab: a checkbox while they can still be followed, face, name and first line of
// about, and at the end Follow / Following (the same toggle as any person row), You, or Muted.
import type { PersonRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { type Ability, abilityText, drawOff } from './can.ts';
import { act } from './note-actions.ts';
import { faceButton, how, nameButton, plainName, saidName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** Not followed yet, not the reader, not muted: who "Follow new" adds. */
export const isNew = (row: PersonRow): boolean => !row.followed && !row.self && !row.author.muted;

export type MemberEnv = {
  readonly env: ViewEnv;
  readonly can: Ability;
  readonly busy: boolean;
  selected(pubkey: string): boolean;
  select(pubkey: string, on: boolean): void;
};

function end(row: PersonRow, m: MemberEnv): HTMLElement {
  if (row.self) return h('span', { class: 'badge' }, t('fpack.you'));
  if (row.author.muted) return h('span', { class: 'faint fpack-muted' }, t('fpack.muted'));
  const button = h(
    'button',
    {
      class: row.followed ? 'btn' : 'btn primary',
      type: 'button',
      'data-f': 'follow',
      title: m.can === 'ok' ? null : abilityText(m.can),
      disabled: m.busy,
      onclick: (e) => {
        e.stopPropagation();
        void act(m.env, (as) => ({
          a: 'follow',
          as,
          pubkey: row.author.pubkey,
          on: !row.followed,
        }));
      },
    },
    t(row.followed ? 'profile.unfollow' : 'profile.follow'),
  );
  drawOff(button, m.can);
  return button;
}

export function memberRow(row: PersonRow, m: MemberEnv): HTMLElement {
  const name = plainName(row.author);
  // Selecting only feeds "Follow selected", which needs a key: without one there is nothing to select for.
  const box =
    isNew(row) && m.can === 'ok'
      ? h('input', {
          type: 'checkbox',
          class: 'fpack-pick',
          'data-f': 'pick',
          checked: m.selected(row.author.pubkey),
          disabled: m.busy,
          'aria-label': t('fpack.select', { name: saidName(row.author) }),
          onchange: (e) => m.select(row.author.pubkey, (e.target as HTMLInputElement).checked),
          onclick: (e) => e.stopPropagation(),
        })
      : m.can === 'ok'
        ? h('span', { class: 'fpack-pick-gap', 'aria-hidden': 'true' })
        : null;
  const el = h(
    'div',
    {
      class: row.author.muted ? 'person fpack-member muted-row' : 'person fpack-member',
      'data-key': row.key,
    },
    box,
    faceButton(row.author, m.env),
    h(
      'div',
      { class: 'pmain' },
      h(
        'div',
        { class: 'nhead' },
        nameButton(row.author, m.env),
        row.followsYou ? h('span', { class: 'badge' }, t('profile.followsYou')) : null,
      ),
      h('div', { class: 'muted clip' }, row.about),
    ),
    end(row, m),
  );
  el.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button, input')) return;
    m.env.open('profile', { pubkey: row.author.pubkey, title: name }, how(e));
  });
  return el;
}
