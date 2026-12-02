// The quick reaction (owner, 2026-12-03: 「リアクションのボタンがlike以外にも設定できるようにしてほしい」): what the Like button
// of a note or an act sends. Chosen per account in Settings, or by holding the button (a right click with a mouse); the
// button then shows the chosen emoji instead of the heart. Pressed again when it is the reader's own, it is taken back.
import type { Reaction } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import type { QuickReaction } from '../shared/settings.ts';
import { able } from './can.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { emojiImg, toast, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export const HEART: QuickReaction = { emoji: '❤️' };

/** The active account's quick reaction; the heart unless one was chosen. */
export const quickOf = (env: ViewEnv): QuickReaction => env.settings.get().quickReaction ?? HEART;
export const isHeart = (q: QuickReaction): boolean => q.emoji === HEART.emoji && !q.url;

/** How the quick reaction reads in words: the emoji, or a custom one's code between colons. */
export const quickText = (q: QuickReaction): string =>
  q.url ? `:${q.emoji.replace(/:/g, '')}:` : q.emoji;

/** The reader's own reaction that the quick button stands for, if they have made it. */
export function quickMine(reactions: readonly Reaction[], q: QuickReaction): Reaction | undefined {
  return reactions.find(
    (r) =>
      r.mine &&
      (q.url
        ? r.url === q.url && r.emoji === q.emoji
        : !r.url && reactionLabel(r.emoji) === q.emoji),
  );
}

/** The button's face: the heart icon, or the chosen emoji at icon size. */
export function quickFace(q: QuickReaction): Element {
  if (isHeart(q)) return icon('heart');
  return h(
    'span',
    { class: 'qface', 'aria-hidden': 'true' },
    q.url ? emojiImg(q.emoji, q.url, false, q) : unicodeEmoji(q.emoji),
  );
}

/** "React" for the heart; "React with 🎉" for another. */
export const quickLabel = (q: QuickReaction): string =>
  isHeart(q) ? t('act.react') : t('quick.with', { emoji: quickText(q) });

/** Opens the picker to choose the quick reaction; the choice can be taken back from its toast. */
export function chooseQuick(env: ViewEnv, anchor: HTMLElement): void {
  if (!env.engine.me() || !able(env)) return;
  const before = env.settings.get().quickReaction;
  openEmojiPicker(env, anchor, (p) => {
    const next: QuickReaction = {
      emoji: p.emoji,
      ...(p.url ? { url: p.url } : {}),
      ...(p.url && p.address ? { address: p.address } : {}),
      ...(p.url && p.set ? { set: p.set } : {}),
    };
    env.settings.patch({ quickReaction: next });
    toast(
      env.layer,
      t('quick.set', { emoji: quickText(next) }),
      () => void env.settings.patch({ quickReaction: before }),
    );
  });
}

/** Holding the quick button (a right click with a mouse) chooses what it sends. */
export function holdToChoose(button: HTMLElement, env: ViewEnv): void {
  button.oncontextmenu = (e) => {
    if (!env.engine.me()) return;
    e.preventDefault();
    e.stopPropagation();
    chooseQuick(env, button);
  };
}

/** The note's Like button follows the quick reaction: its face, its words, and holding it to choose another. */
export function dressQuick<T extends HTMLElement>(
  el: T,
  env: ViewEnv,
  quick: QuickReaction,
  titled: boolean,
): T {
  const key = JSON.stringify(quick);
  if (el.dataset.quick !== key) {
    el.dataset.quick = key;
    el.firstElementChild?.replaceWith(quickFace(quick));
  }
  el.classList.toggle('qpick', !isHeart(quick));
  const label = quickLabel(quick);
  el.setAttribute('aria-label', label);
  if (titled) el.title = label;
  holdToChoose(el, env);
  return el;
}
