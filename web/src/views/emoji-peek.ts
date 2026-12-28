// An emoji in a note, a name or a reaction says what it is: under the pointer after a moment, while it or its
// reaction button has the keyboard, or under a resting finger, a small popover shows it large. A custom emoji shows
// its picture and `:code:`; a Unicode one its name in the reader's language and its shortcode, from the Unicode
// table, which is asked for when the first emoji is approached. Until the table is here (or when it cannot be had)
// the popover shows the emoji alone, and takes the name when it comes only if it still shows that emoji. It takes
// no pointer events for Unicode; custom emoji expose collecting actions without intercepting the note itself.
import { emojiTable, emojiTableNow, glyphFor } from '../shared/emoji-table.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { ability, abilityText, drawOff } from './can.ts';
import { type EmojiEnv, editEmoji, emojiStatus } from './emoji-edit.ts';
import { pictureOf } from './emoji-load.ts';
import { describe, onLongPress } from './emoji-preview.ts';

const EMOJI = 'img.emo, .uemo';
const CHIP = '.rchip, .act-chip';
/** Controls that take the keyboard for the emoji inside them, which have no tab stop of their own: a reaction chip,
 * a name, a mention, a notification's excerpt. With the keyboard on one, the popover shows its first emoji. */
const HOLDER = `${CHIP}, .name, .lnk, .excerpt`;
/** Reaction marks, where a short tap or click on the emoji itself opens the popover (a name or a mention in text is
 * a link first and keeps hover, focus and long press). The mark's own press (toggle, open the note) is not run:
 * on a reaction chip the picture is the details and the rest of the chip, with its count, is the reaction. */
const MARK = '.rchip, .rgmark, .nmark, .act-chip';
const DELAY = 300;

export function installEmojiPeek(layer: HTMLElement, env?: EmojiEnv): void {
  // In the layer only while shown: an empty layer means nothing floats.
  const el = h('div', { class: 'epeek', 'aria-hidden': 'true' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over: Element | undefined;
  /** What showed it: only the keyboard's popover follows the focus. */
  let by: 'pointer' | 'finger' | 'key' = 'pointer';
  let shown: HTMLElement | undefined;
  let keyOrigin: HTMLElement | undefined;
  let disposeStatus: (() => void) | undefined;

  const cancelTimer = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  const hide = (): void => {
    cancelTimer();
    over = shown = undefined;
    disposeStatus?.();
    disposeStatus = undefined;
    el.remove();
  };
  const scheduleHide = (): void => {
    if (by !== 'pointer') return;
    cancelTimer();
    // Only a visible collecting popover needs time to cross the gap to its actions.
    if (el.isConnected && el.classList.contains('collecting')) timer = setTimeout(hide, 180);
    else hide();
  };
  const place = (img: HTMLElement): void => {
    const origin = layer.getBoundingClientRect();
    const zoom = Number(getComputedStyle(el).zoom) || 1;
    const a = img.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const left = Math.max(
      4,
      Math.min(a.left + a.width / 2 - m.width / 2, innerWidth - 4 - m.width),
    );
    const above = a.top - m.height - 6;
    const top = above >= 4 ? above : Math.min(a.bottom + 6, innerHeight - 4 - m.height);
    el.style.left = `${(left - origin.left) / zoom}px`;
    el.style.top = `${(top - origin.top) / zoom}px`;
  };
  const draw = (img: HTMLElement): void => {
    if (img instanceof HTMLImageElement) {
      const url = pictureOf(img);
      let host = '';
      try {
        host = new URL(url).host;
      } catch {
        /* No host for a non-network picture. */
      }
      const set = img.dataset.emojiSet || (host ? t('emoji.from', { host }) : undefined);
      const content = h(
        'div',
        { class: 'epeek-content' },
        describe({ picked: { emoji: img.alt, url }, set }, 0),
      );
      el.classList.toggle('collecting', !!env);
      el.setAttribute('aria-hidden', env ? 'false' : 'true');
      if (!env) return replaceChildren(el, content);
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', t('emoji.custom'));
      const code = img.alt.replace(/^:|:$/g, '');
      const address = img.dataset.emojiAddress;
      const button = (label: 'emoji.collect' | 'emoji.addSet', run: () => void): HTMLElement => {
        const control = h('button', { class: 'btn', type: 'button', onclick: run }, t(label));
        drawOff(control, ability(env.engine));
        return control;
      };
      const status = emojiStatus(env);
      disposeStatus?.();
      disposeStatus = status.dispose;
      replaceChildren(
        el,
        content,
        h(
          'div',
          { class: 'actions' },
          button(
            'emoji.collect',
            () => void editEmoji(env, { type: 'emoji', code, url, address }, true),
          ),
          address
            ? button(
                'emoji.addSet',
                () => void editEmoji(env, { type: 'set', reference: address }, true),
              )
            : null,
        ),
        ability(env.engine) === 'ok'
          ? null
          : h('div', { class: 'rowhy' }, abilityText(ability(env.engine))),
        status.el,
      );
      return;
    }
    el.classList.remove('collecting');
    el.setAttribute('aria-hidden', 'true');
    el.removeAttribute('role');
    el.removeAttribute('aria-label');
    const emoji = img.textContent ?? '';
    const known = glyphFor(emoji);
    replaceChildren(el, describe({ picked: { emoji }, glyph: known?.glyph }, known?.tone ?? 0));
  };
  const show = (img: HTMLElement, how: typeof by): void => {
    cancelTimer();
    by = how;
    if (!img.isConnected) return;
    draw(img);
    layer.append(el);
    shown = img;
    place(img);
    if (img instanceof HTMLImageElement || emojiTableNow()) return;
    // The name comes with the table: drawn only over the emoji that asked for it, never over a later one.
    void emojiTable().then(() => {
      if (shown !== img || !el.isConnected || !img.isConnected || !glyphFor(img.textContent ?? ''))
        return;
      draw(img);
      place(img);
    });
  };
  const emojiIn = (node: EventTarget | null, holders = CHIP): HTMLElement | null => {
    const e = node as Element | null;
    return (
      e?.closest?.<HTMLElement>(EMOJI) ??
      e?.closest?.(holders)?.querySelector<HTMLElement>(EMOJI) ??
      null
    );
  };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch' || (e.target instanceof Node && el.contains(e.target))) return;
    const img = (e.target as Element).closest?.<HTMLElement>(EMOJI);
    if (!img) return;
    if (img === over) {
      if (shown === img && el.isConnected) cancelTimer();
      return;
    }
    hide();
    by = 'pointer';
    over = img;
    if (!(img instanceof HTMLImageElement)) emojiTableNow(); // its name is on the way while the pointer rests
    timer = setTimeout(() => show(img, 'pointer'), DELAY);
  });
  document.addEventListener('pointerout', (e) => {
    if (
      !over ||
      by !== 'pointer' ||
      e.pointerType === 'touch' ||
      !(e.target instanceof Node) ||
      !(over.contains(e.target) || el.contains(e.target))
    )
      return;
    if (
      e.relatedTarget instanceof Node &&
      (over.contains(e.relatedTarget) || el.contains(e.relatedTarget))
    )
      return;
    scheduleHide();
  });
  // The keyboard reaches an emoji that stands alone, or a reaction chip, a name or a mention that holds one.
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Node && el.contains(e.target)) return;
    const img = emojiIn(e.target, HOLDER);
    if (img && (e.target as Element).matches(':focus-visible')) {
      keyOrigin = e.target as HTMLElement;
      show(img, 'key');
    } else if (el.isConnected && by === 'key') hide();
  });
  document.addEventListener('focusout', (e) => {
    if (!el.isConnected || by !== 'key') return;
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    hide();
  });
  el.addEventListener('pointerenter', cancelTimer);
  el.addEventListener('pointerleave', (e) => {
    if (e.relatedTarget instanceof Node && over?.contains(e.relatedTarget)) cancelTimer();
    else scheduleHide();
  });
  el.addEventListener('click', (event) => event.stopPropagation());
  onLongPress(document, `${EMOJI}, ${CHIP}`, (target) => {
    const img = emojiIn(target);
    if (img) show(img, 'finger');
  });
  // A press starts the next thing: the popover of the last one goes (a finger's stays until then).
  // The same mark pressed again only closes it: the click that follows must not show it anew.
  let closedBy: Element | undefined;
  const tapped = (target: EventTarget | null): HTMLElement | null => {
    const img = (target as Element | null)?.closest?.<HTMLElement>(EMOJI) ?? null;
    return img?.closest(MARK) && !(target instanceof Node && el.contains(target)) ? img : null;
  };
  document.addEventListener(
    'pointerdown',
    (event) => {
      const img = tapped(event.target);
      closedBy =
        el.isConnected && by === 'finger' && shown === img ? (img ?? undefined) : undefined;
      if (el.isConnected && !(event.target instanceof Node && el.contains(event.target))) hide();
    },
    true,
  );
  document.addEventListener(
    'click',
    (event) => {
      const img = tapped(event.target);
      if (!img) return;
      event.preventDefault();
      event.stopPropagation();
      if (closedBy !== img) show(img, 'finger');
      closedBy = undefined;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      // Enter or Space on a mark that has the keyboard (a notification's, an Activity row's) is its tap.
      const img = event.key === 'Enter' || event.key === ' ' ? tapped(event.target) : null;
      if (img && img === event.target) {
        event.preventDefault();
        event.stopPropagation();
        show(img, 'key');
        keyOrigin = img;
        return;
      }
      if (!el.isConnected) return;
      const inside = event.target instanceof Node && el.contains(event.target);
      if (event.key === 'Escape') {
        const anchor = keyOrigin?.isConnected ? keyOrigin : shown;
        const pinned = by !== 'pointer';
        hide();
        // A popover that was opened on purpose (a tap, the keyboard) takes the Escape that dismisses it.
        if (inside || pinned) {
          event.preventDefault();
          event.stopPropagation();
          if (inside) anchor?.focus({ preventScroll: true });
        }
      } else if (
        el.classList.contains('collecting') &&
        !inside &&
        by === 'key' &&
        event.target === keyOrigin &&
        (event.key === 'ArrowDown' ||
          (event.key === 'Tab' && !event.shiftKey && keyOrigin === shown))
      ) {
        event.preventDefault();
        event.stopPropagation();
        by = 'key';
        el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      } else if (!inside) hide();
    },
    true,
  );
  // Focus scrolls what it reaches into view, and a list moves by itself as posts arrive (owner Post 435251): what was
  // opened on purpose follows its emoji while that is on screen, and stays put when its row was drawn anew. A hover's
  // goes, unless the pointer is already in it.
  const scrolled = (): void => {
    if (!el.isConnected) return;
    if (by === 'pointer') return void (el.matches(':hover') || hide());
    if (!shown?.isConnected) return;
    const at = shown.getBoundingClientRect();
    if (at.bottom < 0 || at.top > innerHeight) hide();
    else place(shown);
  };
  window.addEventListener('scroll', scrolled, { capture: true, passive: true });
  window.addEventListener('wheel', () => void (!el.isConnected || hide()), {
    capture: true,
    passive: true,
  });
  window.addEventListener('blur', hide);
  env?.engine.accounts.subscribe(hide);
}
