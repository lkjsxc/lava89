// The phone's composer: pressing Post opens the Post tab's own view as a full-screen temporary layer over the
// workspace (the view is mounted once and moved here, so its draft is the tab's draft). It closes itself after a
// successful publish and returns to where the reader was; closing without posting keeps the draft. Its height follows
// the visual viewport, so the composer's action bar stays at the bottom of what is visible above a phone keyboard
// while the text scrolls. On iOS the keyboard seat overrides those dimensions while typing.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { POSTED } from '../views/posted.ts';

/** Under this width the workspace's default holds Post folded to its bar (presets.ts): the phone layout. */
export const PHONE_POST = '(max-width: 759px)';

export type PostLayer = {
  open(tab: string): void;
  /** A press on Post: opens the layer (true) on a phone when the tile is folded; otherwise the tile does its own. */
  press(tab: string, folded: boolean): boolean;
  readonly isOpen: () => boolean;
  dispose(): void;
};

/** `view` gives a tab's element (mounted on first use); `done` runs after the layer is gone. */
export function createPostLayer(
  app: HTMLElement,
  view: (tab: string) => HTMLElement | undefined,
  done: () => void,
): PostLayer {
  let layer: HTMLElement | undefined;
  let restore: HTMLElement | null = null;
  const port = globalThis.visualViewport;
  const seat = (): void => {
    if (!layer || !port) return;
    layer.style.setProperty('--vvh', `${port.height}px`);
    layer.style.setProperty('--vvt', `${port.offsetTop}px`);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !e.defaultPrevented) close();
  };
  function close(): void {
    const el = layer;
    if (!el) return;
    layer = undefined;
    port?.removeEventListener('resize', seat);
    port?.removeEventListener('scroll', seat);
    document.removeEventListener('keydown', keys);
    el.remove(); // the view leaves with it; the next render puts it back in its tile
    document.documentElement.classList.remove('post-open');
    done();
    if (restore?.isConnected) restore.focus({ preventScroll: true });
    restore = null;
  }
  return {
    isOpen: () => layer !== undefined,
    press(tab, folded) {
      if (!folded || !matchMedia(PHONE_POST).matches) return false;
      this.open(tab);
      return true;
    },
    open(tab) {
      const el = view(tab);
      if (!el || layer) return;
      restore = document.activeElement as HTMLElement | null;
      const bar = h(
        'div',
        { class: 'post-head' },
        h(
          'button',
          { class: 'icon', title: t('post.close'), 'aria-label': t('post.close'), onclick: close },
          icon('left'),
        ),
        h('span', { class: 'post-title' }, t('view.compose')),
      );
      layer = h(
        'div',
        { class: 'post-layer', role: 'dialog', 'aria-label': t('view.compose') },
        bar,
        el,
      );
      layer.addEventListener(POSTED, close);
      app.append(layer);
      document.documentElement.classList.add('post-open');
      port?.addEventListener('resize', seat);
      port?.addEventListener('scroll', seat);
      document.addEventListener('keydown', keys);
      seat();
      // The press that opened the layer is still settling (it may move focus to its own target): take the field after.
      const field = el.querySelector<HTMLElement>('textarea');
      field?.focus({ preventScroll: true });
      requestAnimationFrame(() => layer && field?.focus({ preventScroll: true }));
    },
    dispose: close,
  };
}
