// X's own embed frame for one post, in place of the words of its card. The card asks X for nothing until the reader
// presses "Load the post from X"; then one sandboxed frame loads from X, and no script of X's runs in this page. The
// press is not remembered: a card drawn again is the plain card.
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';

const ORIGIN = 'https://platform.twitter.com';
/** How long X may take to draw the post before the card says that it did not. */
export const X_FRAME_WAIT = 12_000;

/** The numeric id of an X post address, the only part of it the frame is given. */
export function xPostId(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i.test(u.hostname)) return null;
    return /^\/[^/]+(?:\/web)?\/status(?:es)?\/(\d{1,20})(?:\/|$)/.exec(u.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The height X's frame reports for its post, or null for any other message. */
export function xFrameHeight(data: unknown): number | null {
  const call = (data as { 'twttr.embed'?: { method?: unknown; params?: unknown } } | null)?.[
    'twttr.embed'
  ];
  if (call?.method !== 'twttr.private.resize' || !Array.isArray(call.params)) return null;
  const height = (call.params[0] as { height?: unknown } | undefined)?.height;
  return typeof height === 'number' && height > 0 ? Math.min(Math.ceil(height), 2400) : null;
}

const dark = (): boolean => {
  const set = document.documentElement.dataset.theme;
  return set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

/** Puts the words back in each card of `root` that shows X's frame. A frame taken out of the page and put back asks X
 * again, which only a press may do, so a view that leaves the page closes its frames first (wm/render-views.ts). */
export function closeXFrames(root: ParentNode): void {
  for (const box of root.querySelectorAll<HTMLElement>('.xframebox')) closers.get(box)?.();
}
const closers = new WeakMap<HTMLElement, () => void>(); // Weak index; each drawn card owns its frame.

type XFrame = { el: HTMLElement; dispose: () => void };

/** The frame, a hold that says it is loading until X reports a height. `failed` runs if X draws nothing in time. */
function createXFrame(id: string, site: string, failed: () => void): XFrame {
  const query = new URLSearchParams({
    id,
    dnt: 'true',
    hideThread: 'true',
    lang: getLang(),
    theme: dark() ? 'dark' : 'light',
  });
  const frame = h('iframe', {
    class: 'xframe',
    title: t('post.frame', { site }),
    sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
    allow: 'fullscreen',
    referrerpolicy: 'no-referrer',
    // As X's own widget does: its height is known, so a scrollbar would only narrow the post.
    scrolling: 'no',
    src: `${ORIGIN}/embed/Tweet.html?${query}`,
  });
  const wait = h('span', { class: 'xwait', role: 'status' }, t('post.frameLoading', { site }));
  const el = h(
    'div',
    { class: 'xframebox', role: 'group', tabindex: '-1', 'aria-label': t('post.frame', { site }) },
    frame,
    wait,
  );
  let timer: ReturnType<typeof setTimeout>;
  const hold = (): void => {
    clearTimeout(timer);
    el.setAttribute('data-wait', '');
    wait.hidden = false;
    timer = setTimeout(failed, X_FRAME_WAIT);
  };
  const heard = (e: MessageEvent): void => {
    if (e.origin !== ORIGIN || e.source !== frame.contentWindow) return;
    const height = xFrameHeight(e.data);
    if (height === null) return;
    clearTimeout(timer);
    frame.style.height = `${height}px`;
    el.removeAttribute('data-wait');
    wait.hidden = true;
  };
  // A card moved within its list loads its frame again: the same wait applies.
  let loaded = false;
  frame.addEventListener('load', () => {
    if (loaded) hold();
    loaded = true;
  });
  addEventListener('message', heard);
  hold();
  return {
    el,
    dispose: () => {
      clearTimeout(timer);
      removeEventListener('message', heard);
      frame.remove();
    },
  };
}

let rows = 0;

/** The picture is on X: a row that says so, and a press that puts X's own frame in place of the card's words. */
export function awayRow(
  card: HTMLElement,
  src: string,
  site: string,
  own: (release: () => void) => void,
): HTMLElement {
  const said = `xaway-${++rows}`;
  const words = h('span', { class: 'xawaywords', id: said }, t('post.mediaAway', { site }));
  const row = h('div', { class: 'xaway' }, icon('image'), words);
  const id = xPostId(src);
  if (!id) return row;
  let current: XFrame | undefined;
  own(() => current?.dispose());
  const show = (): void => {
    const plain = [...card.children].filter(
      (c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('xfoot'),
    );
    const close = (): void => {
      // The keyboard goes back to the button only from the frame; a reader who has moved on keeps their place.
      const here = frame.el.contains(document.activeElement);
      current = undefined;
      frame.dispose();
      frame.el.remove();
      for (const c of plain) c.hidden = false;
      if (here) press.focus({ preventScroll: true });
    };
    const frame = createXFrame(id, site, () => {
      close();
      words.textContent = t('post.frameFailed', { site });
    });
    current = frame;
    closers.set(frame.el, close);
    for (const c of plain) c.hidden = true;
    card.prepend(frame.el);
    // The pressed button is gone, so the keyboard goes on from the frame.
    frame.el.focus({ preventScroll: true });
  };
  const press = h(
    'button',
    {
      class: 'btn xshow',
      type: 'button',
      title: t('post.showHereHint', { site }),
      'aria-describedby': said,
      onclick: (e) => {
        e.stopPropagation();
        show();
      },
    },
    t('post.showHere', { site }),
  );
  row.append(press);
  return row;
}
