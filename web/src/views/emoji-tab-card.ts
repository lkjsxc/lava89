// Parts of the Custom emoji tab: a set's card, its detail, and the save/remove control with its honest status line.
import type { EmojiSetCapability } from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { failureText } from './can.ts';
import { withCountActions } from './count-actions.ts';
import { emojiPicture } from './emoji-preview.ts';
import { renderNote } from './note.ts';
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
  const guest = can === 'signed-out';
  const off = can !== 'writable' && !guest;
  const button = h(
    'button',
    {
      class: row.saved || guest ? 'btn ecat-act' : 'btn primary ecat-act',
      type: 'button',
      'data-f': 'save',
      disabled: busy || off,
      'aria-pressed': guest ? null : row.saved,
      title: off ? whyOff(can) : row.membershipKnown ? '' : t('ecat.unknown'),
    },
    t(guest ? 'ecat.hub.signSave' : row.saved ? 'ecat.isSaved' : 'ecat.save'),
  );
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (guest) c.env.open('account');
    else c.toggle(row);
  });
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
  return h('div', { class: 'ecat-save' }, edit, button);
}

/** Why Save is off and what the last attempt did: always text, never only a tooltip. */
export function statusLine(row: EmojiDiscoveryRow, c: CardEnv): HTMLElement | null {
  const p = c.progress(row);
  const why = c.capability() === 'signed-out' ? '' : whyOff(c.capability());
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
  const open = (event: Event): void => {
    event.stopPropagation();
    c.open(row);
  };
  const body = h(
    'div',
    { class: 'ecat-set-body' },
    h(
      'button',
      { class: 'lnk ecat-set-title', type: 'button', 'data-f': 'open', onclick: open },
      row.title,
    ),
    row.description ? h('span', { class: 'ecat-excerpt muted' }, row.description) : null,
    h(
      'span',
      { class: 'ecat-set-meta muted' },
      t(row.available ? 'emoji.count' : 'emoji.unavailable', { n: row.count }),
      c.own(row) ? [' · ', t('ecat.hub.made')] : null,
    ),
    row.preview.length
      ? h(
          'button',
          {
            class: 'ecat-strip',
            type: 'button',
            'aria-label': t('ecat.open', { title: row.title }),
            onclick: open,
          },
          row.preview.slice(0, 12).map((e) => emojiPicture(`:${e.code}:`, e.url, 'ecat-pic')),
        )
      : null,
    saveControl(row, c),
    statusLine(row, c),
  );
  const note = row.note;
  if (!note) return h('div', { class: 'ecat-unavailable' }, body);
  const activity = withCountActions(note, c.env.engine.me());
  return renderNote(activity, c.env, false, undefined, body);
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
