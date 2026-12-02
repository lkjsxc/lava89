// Parts of the Custom emoji tab: a set's card, its detail, and the save/remove control with its honest status line.
import type { EmojiSetCapability } from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { failureText } from './can.ts';
import { emojiPicture } from './emoji-preview.ts';
import { copy, faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** What one save or remove has reached. `saved` means a relay accepted the list, never just the local flag. */
export type Progress = {
  readonly phase: 'signing' | 'sending' | 'saved' | 'failed';
  readonly n: number;
  readonly error?: Failure;
};
export type CardEnv = {
  readonly env: ViewEnv;
  capability(): EmojiSetCapability;
  progress(row: EmojiDiscoveryRow): Progress | undefined;
  toggle(row: EmojiDiscoveryRow): void;
  open(row: Pick<EmojiDiscoveryRow, 'address'>): void;
  /** True for the signed-in reader's own set: Edit is offered (the engine still checks authority). */
  own(row: EmojiDiscoveryRow): boolean;
  edit(row: EmojiDiscoveryRow): void;
};

const progressText = (p: Progress): string =>
  p.phase === 'failed'
    ? failureText(p.error)
    : p.phase === 'saved'
      ? t('emoji.saved', { n: p.n })
      : t(p.phase === 'signing' ? 'emoji.signing' : 'emoji.sending');

/** The reason Save is off. Public browsing never asks for a login. */
export const whyOff = (c: EmojiSetCapability): string =>
  c === 'writable' ? '' : t(`ecat.why.${c}` as Key);

function saveControl(row: EmojiDiscoveryRow, c: CardEnv): HTMLElement {
  const can = c.capability();
  const p = c.progress(row);
  const busy = p?.phase === 'signing' || p?.phase === 'sending';
  const off = can !== 'writable';
  const button = h(
    'button',
    {
      class: row.saved ? 'btn ecat-act' : 'btn primary ecat-act',
      type: 'button',
      'data-f': 'save',
      disabled: busy || off,
      title: off ? whyOff(can) : row.membershipKnown ? '' : t('ecat.unknown'),
    },
    row.saved ? t('ecat.remove') : t('ecat.save'),
  );
  button.addEventListener('click', (e) => (e.stopPropagation(), c.toggle(row)));
  const edit = c.own(row)
    ? h(
        'button',
        {
          class: 'btn ecat-act',
          type: 'button',
          'data-f': 'edit',
          onclick: (e: Event) => (e.stopPropagation(), c.edit(row)),
        },
        t('ecat.edit'),
      )
    : null;
  return h(
    'div',
    { class: 'ecat-save' },
    row.saved ? h('span', { class: 'ecat-chip' }, t('ecat.isSaved')) : null,
    edit,
    button,
  );
}

/** Why Save is off and what the last attempt did: always text, never only a tooltip. */
export function statusLine(row: EmojiDiscoveryRow, c: CardEnv): HTMLElement | null {
  const p = c.progress(row);
  const why = whyOff(c.capability());
  const text = p ? progressText(p) : why;
  if (!text) return null;
  return h(
    'div',
    {
      class: p?.phase === 'failed' ? 'ecat-status muted error' : 'ecat-status muted',
      role: 'status',
    },
    text,
  );
}

const byLine = (row: EmojiDiscoveryRow, env: ViewEnv): HTMLElement =>
  h(
    'div',
    { class: 'ecat-by' },
    nameButton(row.author, env, 'name'),
    h(
      'span',
      { class: 'muted' },
      row.available ? t('emoji.count', { n: row.count }) : t('emoji.unavailable'),
    ),
  );

export function setCard(row: EmojiDiscoveryRow, c: CardEnv): HTMLElement {
  const card = h(
    'div',
    {
      class: 'ecat-card',
      tabindex: 0,
      role: 'link',
      'data-f': 'open',
      'aria-label': t('ecat.open', { title: row.title }),
    },
    h(
      'div',
      { class: 'ecat-head' },
      faceButton(row.author, c.env, 'av sm'),
      h(
        'div',
        { class: 'ecat-title' },
        h('b', { class: 'clip', title: row.title }, row.title),
        byLine(row, c.env),
      ),
      saveControl(row, c),
    ),
    h(
      'div',
      { class: 'ecat-strip' },
      row.preview.slice(0, 8).map((e) => emojiPicture(`:${e.code}:`, e.url, 'ecat-pic')),
    ),
    statusLine(row, c),
  );
  card.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('button')) c.open(row);
  });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === card) e.preventDefault(), c.open(row);
  });
  return card;
}

export function setDetail(
  row: EmojiDiscoveryRow,
  c: CardEnv,
  back: () => void,
  backLabel: string,
): HTMLElement {
  const link = row.naddr ?? row.address;
  const copyButton = (label: string): HTMLElement =>
    h('button', { class: 'btn', type: 'button', onclick: () => void copy(c.env, link) }, label);
  return h(
    'div',
    { class: 'ecat-detail' },
    h('button', { class: 'lnk ecat-back', type: 'button', onclick: back }, `‹ ${backLabel}`),
    h(
      'div',
      { class: 'ecat-head' },
      faceButton(row.author, c.env, 'av'),
      h(
        'div',
        { class: 'ecat-title' },
        h('h2', { class: 'ecat-name', title: row.title }, row.title),
        byLine(row, c.env),
      ),
    ),
    h(
      'div',
      { class: 'ecat-actions' },
      saveControl(row, c),
      copyButton(t(row.naddr ? 'ecat.copyNaddr' : 'ecat.copyAddress')),
    ),
    statusLine(row, c),
    row.description ? h('p', { class: 'ecat-desc' }, row.description) : null,
    h(
      'div',
      { class: 'ecat-grid', role: 'list', 'aria-label': t('ecat.grid') },
      row.emojis.map((e) =>
        h(
          'button',
          {
            class: 'ecat-cell',
            type: 'button',
            role: 'listitem',
            title: t('ecat.copy', { code: e.code }),
            onclick: () => void copy(c.env, `:${e.code}:`),
          },
          emojiPicture(`:${e.code}:`, e.url, 'ecat-big'),
          h('span', { class: 'clip' }, `:${e.code}:`),
        ),
      ),
    ),
    row.limited ? h('div', { class: 'muted' }, t('ecat.limited', { n: row.emojis.length })) : null,
    h(
      'div',
      { class: 'ecat-relays' },
      h('b', null, t('ecat.relays')),
      row.relays.length
        ? h(
            'ul',
            null,
            row.relays.map((r) => h('li', { class: 'clip', title: r }, r)),
          )
        : h('div', { class: 'muted' }, t('ecat.noRelays')),
      h('div', { class: 'muted' }, t('ecat.relaysNote')),
    ),
  );
}
