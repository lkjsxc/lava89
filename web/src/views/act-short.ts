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

/** " zapped you 21 sats" in full; a small zap mark and the number when the row is short. */
export const shortZap = (words: string, sats: number): HTMLElement =>
  h(
    'span',
    { class: 'ashort-more' },
    h('span', { class: 'ashort-words' }, words),
    h(
      'span',
      { class: 'ashort-mark', role: 'img', 'aria-label': bare(words), title: bare(words) },
      icon('zap'),
      String(sats),
    ),
  );

/** " · your reaction" in full; the reader's own reaction emoji (or the repost or zap mark) when the row is short. */
export function shortTarget(words: string, act: ActRef): HTMLElement {
  const emoji = act.emoji?.emoji ?? '+';
  const glyph =
    act.type !== 'reaction'
      ? icon(act.type)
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
