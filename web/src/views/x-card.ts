// A card for an X post whose picture only X's own frame can show (x-frame.ts). The post loads by itself a little before
// the reader reaches it (owner, Post 392969, 2026-12-25), unless Settings, "Posts from X" is off: then a press loads it.
// The words stay readable until X has drawn the post, in the room the post will take, so the rows below stay put.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { learnMediaSize, mediaSize } from '../shared/public-media.ts';
import { createXFrame, type XFrame, xPostId } from './x-frame.ts';

// Each frame is a page of X's own, so only the posts around the reader have one: it loads within AHEAD of the list's
// edge and goes beyond KEEP, and its room stays.
const AHEAD = '150% 0px';
const KEEP = '400% 0px';
/** A card must stay near this long before X is asked: a fling past it asks for nothing. */
const SETTLE = 150;
/** Off the screen, a height unchanged for this long is the post's: X often corrects its first one. */
const QUIET = 500;
/** X corrects its first height while the post's parts arrive; a later change is the reader's own press in the post. */
const CORRECTS = 2500;
/** After X could not be reached (a blocker, no network) other cards keep their words and their button this long. */
const REST = 5 * 60_000;
/** The card's own edge, clear around X's frame. */
const EDGE = 2;
let restUntil = 0;
addEventListener('online', () => {
  restUntil = 0;
});

/** The usual room of a post with a picture: its words here, a 16:9 picture, and what X puts around them. */
const usual = (card: HTMLElement): number =>
  Math.round(card.offsetHeight + card.offsetWidth * 0.5625 + 124);
const roomKey = (id: string, width: number): string =>
  `https://x.com/i/status/${id}?width=${Math.round(width)}`;

const fits = new WeakMap<Element, () => void>(); // Weak index; each drawn card owns its watches.
/** Reserves the room of new cards at once, so that the list places its rows by their final height. */
export function fitXCards(rows: readonly HTMLElement[]): void {
  for (const row of rows) for (const card of row.querySelectorAll('.xpost')) fits.get(card)?.();
}

/** Fills the card's picture row: it says where the picture is, and X's frame takes the card's place when it is drawn. */
export function awayRow(
  card: HTMLElement,
  src: string,
  site: string,
  own: (release: () => void) => void,
  auto: boolean,
): HTMLElement {
  const words = h('span', { class: 'xawaywords' }, t('post.mediaAway', { site }));
  const row = h('div', { class: 'xaway' }, icon('image'), words);
  const id = xPostId(src);
  if (!id) return row;

  let frame: XFrame | undefined;
  let asked = false; // by a press
  let placing: ReturnType<typeof setInterval> | undefined;
  let drawnAt = 0;
  let missing = false; // X does not show this post: only a press asks again
  let onScreen = false;
  let pending: number | undefined; // a height that waits until the card is off the screen
  let soon: ReturnType<typeof setTimeout> | undefined;
  let reveal: (() => void) | undefined; // X has drawn the post and the words still stand
  let watches: IntersectionObserver[] = [];
  let width = 0;

  const room = (px: number | undefined): void => {
    card.style.height = px === undefined ? '' : `${px}px`;
  };
  const settle = (): void => {
    if (pending === undefined) return;
    room(pending || undefined);
    pending = undefined;
    card.classList.remove('xcut');
  };
  /** Takes the height now, or once the reader has passed the card. 0 is the height of the words. */
  const want = (px: number, now: boolean): void => {
    pending = px;
    if (now || !onScreen) return settle();
    card.classList.toggle('xcut', px > card.offsetHeight + 1);
  };
  const close = (): void => {
    clearInterval(placing);
    clearTimeout(soon);
    soon = reveal = undefined;
    // The keyboard goes back to the button only from the frame; a reader who has moved on keeps their place.
    const here = frame?.el.contains(document.activeElement);
    frame?.dispose();
    frame = undefined;
    card.classList.remove('xwait', 'xdrawn', 'xcut');
    words.textContent = t('post.mediaAway', { site });
    if (here && press.isConnected) press.focus({ preventScroll: true });
  };
  const load = (pressed: boolean): void => {
    asked = pressed;
    if (frame) return;
    if (!pressed) press.remove();
    card.classList.add('xwait');
    words.textContent = t('post.frameLoading', { site });
    drawnAt = 0;
    const mine = createXFrame(
      id,
      site,
      (height) => {
        restUntil = 0;
        drawnAt ||= performance.now();
        learnMediaSize(roomKey(id, card.offsetWidth), Math.round(card.offsetWidth), height + EDGE);
        const show = (): void => {
          clearTimeout(soon);
          reveal = undefined;
          // The pressed button goes away, so the keyboard goes on from the frame.
          clearInterval(placing);
          mine.el.style.top = mine.el.style.left = '';
          const here = asked && row.contains(document.activeElement);
          card.classList.replace('xwait', 'xdrawn');
          mine.el.style.width = '';
          want(height + EDGE, asked || performance.now() - drawnAt > CORRECTS);
          if (here) mine.el.focus({ preventScroll: true });
        };
        if (onScreen || asked || card.classList.contains('xdrawn')) return show();
        clearTimeout(soon);
        soon = setTimeout(show, QUIET);
        reveal = show;
      },
      (answered) => {
        close();
        missing = answered;
        if (!answered) restUntil = performance.now() + REST;
        words.textContent = t('post.frameFailed', { site });
        row.append(press);
        want(0, false);
      },
      () => {
        drawnAt = 0;
      },
    );
    frame = mine;
    mine.el.style.width = `${card.offsetWidth - EDGE}px`;
    card.append(mine.el);
    // The list shifts its rows by `translate` at times, and a fixed box then follows the list, not the window.
    const place = (): void => {
      const view = (card.closest('.view') ?? document.documentElement).getBoundingClientRect();
      const box = mine.el.getBoundingClientRect();
      const top = Math.max(0, view.top);
      if (box.top >= top - 1 && box.top < Math.min(innerHeight, view.bottom) - 100) return;
      mine.el.style.top = `${(Number.parseFloat(mine.el.style.top) || 0) + top - box.top}px`;
    };
    place();
    placing = setInterval(place, 200);
  };
  const press = h(
    'button',
    {
      class: 'btn xshow',
      type: 'button',
      title: t('post.showHereHint', { site }),
      onclick: (e) => {
        e.stopPropagation();
        missing = false;
        load(true);
      },
    },
    t('post.showHere', { site }),
  );
  const more = h(
    'button',
    {
      class: 'btn xmore',
      type: 'button',
      onclick: (e) => {
        e.stopPropagation();
        settle();
      },
    },
    t('note.more'),
  );
  card.append(more);

  const wants = (): boolean => auto && !missing && performance.now() >= restUntil;
  const reserve = (): void => room(mediaSize(roomKey(id, card.offsetWidth))?.h ?? usual(card));
  const watch = (root: Element | null, rootMargin: string, seen: (near: boolean) => void): void => {
    const io = new IntersectionObserver((all) => seen(all.at(-1)?.isIntersecting === true), {
      root,
      rootMargin,
    });
    io.observe(card);
    watches.push(io);
  };
  const leave = (): void => {
    for (const io of watches) io.disconnect();
    watches = [];
    onScreen = false;
    settle();
    close();
  };
  // The card has a box only while its view is on the page: a tab put away gives up its frame.
  const fit = (): void => {
    if (!card.offsetWidth) return leave();
    if (width !== card.offsetWidth && !frame) {
      room(undefined);
      if (wants()) reserve();
      else row.append(press);
    }
    width = card.offsetWidth;
    if (watches.length) return;
    const root = card.closest('.view');
    watch(root, '0px', (on) => {
      onScreen = on;
      if (on) reveal?.();
      else settle();
    });
    watch(root, AHEAD, (near) => {
      if (frame) return;
      clearTimeout(soon);
      soon = undefined;
      if (near && wants()) {
        if (!card.style.height && !onScreen) reserve();
        soon = setTimeout(() => load(false), SETTLE);
      } else if (near && auto && !missing) {
        row.append(press);
        want(0, false);
      }
    });
    watch(root, KEEP, (near) => {
      if (!near && frame) close();
    });
  };
  fits.set(card, fit);
  const boxed = new ResizeObserver(fit);
  boxed.observe(card);
  own(() => {
    boxed.disconnect();
    leave();
  });
  return row;
}
