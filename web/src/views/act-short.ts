// The two short pieces after an actor's name on an act row: "and 4 others" and " · your reaction". Each is drawn
// twice, the words and a compact mark, and the row's own width picks one (act-short.css), so a short row keeps the
// name and a roomy row keeps the words. The words stay in the compact mark's title and accessible name.
import type { ActRef } from '../engine/protocol.ts';
import { moreText } from '../shared/attribution.ts';
import { h } from '../shared/h.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { emojiImg, unicodeEmoji } from './parts.ts';

const bare = (words: string): string => words.replace(/^[\s·]+/, '').trim();

/** " and 4 others" in full, "+4" when the row is short. Nothing for no others. */
export function shortMore(more: number): HTMLElement | null {
  if (more <= 0) return null;
  const words = moreText(more);
  return h(
    'span',
    { class: 'ashort-more' },
    h('span', { class: 'ashort-words' }, words),
    h(
      'span',
      { class: 'ashort-mark', role: 'img', 'aria-label': bare(words), title: bare(words) },
      `+${more}`,
    ),
  );
}

/** " zapped you 21 sats" in full; the amount alone when the row is short, as the mark at its start says it is a zap. */
export const shortZap = (words: string, amount: string): HTMLElement =>
  h(
    'span',
    { class: 'ashort-more' },
    h('span', { class: 'ashort-words' }, words),
    h(
      'span',
      { class: 'ashort-mark', role: 'img', 'aria-label': bare(words), title: bare(words) },
      amount,
    ),
  );

/** " · your reaction" in full; the reader's own reaction emoji (or the repost mark) when the row is short. */
export function shortTarget(words: string, act: ActRef): HTMLElement {
  const emoji = act.emoji?.emoji ?? '+';
  const glyph =
    act.type === 'repost'
      ? icon('repost')
      : emoji.startsWith(':') && act.emoji?.url
        ? emojiImg(emoji, act.emoji.url, false, act.emoji)
        : h('span', null, unicodeEmoji(reactionLabel(emoji)));
  return h(
    'span',
    { class: 'ashort-target' },
    h('span', { class: 'ashort-words' }, words),
    h(
      'span',
      { class: 'ashort-glyph', role: 'img', 'aria-label': bare(words), title: bare(words) },
      glyph,
    ),
  );
}
