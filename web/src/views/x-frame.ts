// X's own embed frame for one post, in place of the words of its card: X gives its pictures to nobody else. The frame
// is sandboxed and no script of X's runs in this page. When it loads, and the room it takes, is x-card.ts's.
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';

const ORIGIN = 'https://platform.twitter.com';
/** How long X may take to draw the post before the card says that it did not. */
export const X_FRAME_WAIT = 12_000;
/** X reports the size of its "not found" box too, but never says that it drew a post. */
const X_DRAW_WAIT = 3000;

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

type Call = { method?: unknown; params?: unknown } | undefined;
const callOf = (data: unknown): Call => (data as { 'twttr.embed'?: Call } | null)?.['twttr.embed'];

/** The height X's frame reports for its post, or null for any other message. */
export function xFrameHeight(data: unknown): number | null {
  const call = callOf(data);
  if (call?.method !== 'twttr.private.resize' || !Array.isArray(call.params)) return null;
  const height = (call.params[0] as { height?: unknown } | undefined)?.height;
  return typeof height === 'number' && height > 0 ? Math.min(Math.ceil(height), 2400) : null;
}

const dark = (): boolean => {
  const set = document.documentElement.dataset.theme;
  return set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

export type XFrame = { el: HTMLElement; dispose: () => void };

/** The frame. `drawn` runs with the post's height once X has drawn it and whenever the height changes; `failed` once,
 * when X draws nothing in time (`answered`: X was reached, so only this post is missing). `again` runs when the frame was
 * moved in the page, which loads it anew. */
export function createXFrame(
  id: string,
  site: string,
  drawn: (height: number) => void,
  failed: (answered: boolean) => void,
  again: () => void,
): XFrame {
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
    // Where the browser knows this, X gets none of the cookies it keeps here, a login among them.
    credentialless: '',
    sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
    allow: 'fullscreen',
    referrerpolicy: 'no-referrer',
    // As X's own widget does: its height is known, so a scrollbar would only narrow the post.
    scrolling: 'no',
    src: `${ORIGIN}/embed/Tweet.html?${query}`,
  });
  const el = h(
    'div',
    { class: 'xframebox', role: 'group', tabindex: '-1', 'aria-label': t('post.frame', { site }) },
    frame,
  );
  let height = 0;
  let rendered = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A page out of sight draws nothing, so only time in sight counts. */
  const wait = (): void => {
    clearTimeout(timer);
    if (document.hidden || (rendered && height)) return;
    const answered = height > 0;
    timer = setTimeout(() => failed(answered), answered ? X_DRAW_WAIT : X_FRAME_WAIT);
  };
  let loaded = false;
  frame.addEventListener('load', () => {
    if (loaded) {
      rendered = false;
      height = 0;
      again();
      wait();
    }
    loaded = true;
  });
  const heard = (e: MessageEvent): void => {
    if (e.origin !== ORIGIN || e.source !== frame.contentWindow) return;
    const next = xFrameHeight(e.data);
    if (next !== null) {
      const first = !height;
      height = next;
      if (first) wait();
      frame.style.height = `${height}px`;
    } else if (callOf(e.data)?.method === 'twttr.private.rendered') rendered = true;
    else return;
    if (!rendered || !height) return;
    clearTimeout(timer);
    drawn(height);
  };
  addEventListener('message', heard);
  document.addEventListener('visibilitychange', wait);
  wait();
  return {
    el,
    dispose: () => {
      clearTimeout(timer);
      removeEventListener('message', heard);
      document.removeEventListener('visibilitychange', wait);
      el.remove();
    },
  };
}
