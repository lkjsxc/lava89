import type { ActRef, NoteRow } from '../engine/protocol.ts';
import { isEmojiGrapheme } from '../shared/emoji-text.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actControls } from './act-controls.ts';
import { displayName, emojiImg, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentTime } from './their-home.ts';
import { zapSats } from './zap-receipts.ts';

/** A display-only act: the existing reaction chip without a count, or the repost mark. A Unicode emoji chip is
 * itself the emoji's mark (emoji-peek.ts). `alone`: it is not inside a button, so its emoji is a tab stop of its
 * own; inside one (a notification's excerpt) the button takes the keyboard for it. */
export function actChip(act: ActRef, alone = false): HTMLElement {
  if (act.type === 'repost')
    return h('span', { class: 'act-chip act-repost', title: t('act.repost') }, icon('repost'));
  if (act.type === 'zap')
    return h(
      'span',
      { class: 'act-chip act-zap', title: t('act.zap') },
      icon('zap'),
      t('zap.sats', { amount: zapSats(act.amountMsat ?? 0) }),
    );
  const emoji = act.emoji?.emoji ?? '+';
  const url = emoji.startsWith(':') ? act.emoji?.url : undefined;
  const label = reactionLabel(emoji);
  const mark = !url && isEmojiGrapheme(label);
  return h(
    'span',
    {
      class: mark ? 'rchip act-chip uemo' : 'rchip act-chip',
      title: url || mark ? null : label,
      tabindex: mark && alone ? 0 : null,
    },
    url ? emojiImg(emoji, url, alone, act.emoji) : label,
  );
}

/** What an act says where it stands for a note's words: its chip, who a zap of a profile went to, and a zap's words. */
export const actWords = (act: ActRef): (HTMLElement | null)[] => [
  actChip(act, true),
  act.recipient
    ? h(
        'span',
        { class: 'act-to' },
        h('span', { role: 'img', 'aria-label': t('zaps.to') }, icon('right')),
        h('bdi', null, displayName(act.recipient)),
      )
    : null,
  act.comment ? h('span', { class: 'act-said', dir: 'auto' }, act.comment) : null,
];

function context(row: NoteRow, env: ViewEnv): HTMLElement | null {
  if (!row.act) return null;
  const target = row.actOn;
  const moment = { actor: row.act.actor, at: row.act.at ?? row.at };
  if (!target) {
    if (row.act.type !== 'reaction') return null;
    return h(
      'div',
      { class: 'ctx act-context' },
      actChip(row.act, true),
      h(
        'span',
        { class: 'act-phrase' },
        nameButton(row.act.actor, env, 'name quiet'),
        h('span', null, t('act.said.reaction')),
      ),
      momentTime(moment, env),
      actControls(row.act, env, { placement: 'line', moment }),
    );
  }
  const [before = '', after = ''] = t(`act.on.${target.type}`).split('{name}');
  return h(
    'div',
    { class: 'ctx act-context' },
    actChip(row.act, true),
    h(
      'span',
      { class: 'act-phrase' },
      h('span', null, before),
      nameButton(target.actor, env, 'name quiet'),
      h('span', null, after),
    ),
    actChip(target, true),
    momentTime(moment, env),
    actControls(row.act, env, { placement: 'line', moment }),
  );
}

const drawn = new WeakMap<HTMLElement, string>();
/** Late metadata changes only the context line; the terminal note body stays in place. */
export function patchActContext(el: HTMLElement, row: NoteRow, env: ViewEnv): void {
  const signature = JSON.stringify([row.act, row.actOn, row.at, env.settings.get().relativeTime]);
  if (drawn.get(el) === signature) return;
  drawn.set(el, signature);
  const old = el.querySelector<HTMLElement>(':scope > .act-context');
  const focused =
    old?.querySelector('.name') === document.activeElement
      ? '.name'
      : old?.querySelector('.tmoment') === document.activeElement
        ? '.tmoment'
        : null;
  const next = context(row, env);
  if (old && next) old.replaceWith(next);
  else if (old) old.remove();
  else if (next) el.prepend(next);
  if (focused) next?.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
}
