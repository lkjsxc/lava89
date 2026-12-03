// Live counts and marks update the same targets from pointerdown through click.
import type { Reaction } from '../engine/protocol.ts';
import { isEmojiGrapheme } from '../shared/emoji-text.ts';
import { countText } from '../shared/format.ts';
import { h, setAttrs, syncChildren } from '../shared/h.ts';
import { getLang } from '../shared/i18n.ts';
import { type IconName, icon } from '../shared/icons.ts';
import { emojiImg, unicodeEmoji } from './parts.ts';

export function actionButton(
  actions: HTMLElement,
  name: IconName,
  label: string,
  title: string,
  count: string,
  on: boolean,
  off: boolean,
): HTMLButtonElement {
  const button =
    actions.querySelector<HTMLButtonElement>(`:scope > button.a-${name}`) ??
    h('button', null, icon(name), h('span'));
  setAttrs(button, {
    class: `act a-${name}${on ? ' on' : ''}${off ? ' off' : ''}`,
    title,
    'aria-label': label,
    'aria-pressed': on,
    'aria-disabled': off ? true : null,
  });
  const text = button.lastElementChild;
  if (text && text.textContent !== count) text.textContent = count;
  return button;
}

const chipKey = (emoji: string, url?: string): string => JSON.stringify([emoji, url ?? '']);

export function updateChips(
  reactions: readonly Reaction[],
  partial: boolean,
  run: (reaction: Reaction) => void,
  chips: HTMLElement = h('div', { class: 'chips' }),
  /** Fixed ends of the row (the who-reacted disclosure and its panel); the chips sit between them. */
  ends?: { readonly first: HTMLElement; readonly last: HTMLElement } | null,
  pending?: (reaction: Reaction) => boolean,
): HTMLElement {
  const previous = new Map(
    [...chips.querySelectorAll<HTMLButtonElement>(':scope > .rchip')].map((chip) => [
      chipKey(chip.dataset.emoji ?? '', chip.dataset.emojiUrl),
      chip,
    ]),
  );
  syncChildren(chips, [
    ends?.first ?? null,
    ...reactions.map((r) => {
      const chip =
        previous.get(chipKey(r.emoji, r.url)) ??
        h(
          'button',
          {
            'data-emoji': r.emoji,
            'data-emoji-url': r.url ?? '',
            title: r.url || isEmojiGrapheme(r.emoji) ? null : r.emoji,
          },
          r.url ? emojiImg(r.emoji, r.url, false, r) : unicodeEmoji(r.emoji),
          h('span'),
        );
      chip.className = r.mine ? 'rchip on' : 'rchip';
      setAttrs(chip, { 'aria-pressed': r.mine, 'aria-busy': pending?.(r) ? 'true' : null });
      const art = chip.firstElementChild;
      if (r.url && art) setAttrs(art, { 'data-emoji-address': r.address, 'data-emoji-set': r.set });
      const text = chip.lastElementChild;
      const count = countText(r.count, partial, getLang());
      if (text && text.textContent !== count) text.textContent = count;
      chip.onclick = (e) => {
        e.stopPropagation();
        if (e.detail <= 1) run(r);
      };
      return chip;
    }),
    ends?.last ?? null,
  ]);
  return chips;
}
