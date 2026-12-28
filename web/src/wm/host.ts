// The page frame: the bar (at the top; on a phone by default at the bottom), the tiling area beside it and the overlay
// layer for menus and drag previews. Tile tab bars follow the bar to its edge unless the reader chose one.
// (ytenrich mounts the same three parts in a shadow root over YouTube; lava89 owns the page, so they sit in <body>.)
import { h } from '../shared/h.ts';
import type { Settings } from '../shared/settings.ts';
import { type BarClose, createBarClose } from './bar-close.ts';
import { createLinkHints } from './link-hints.ts';
import { keepPageInPlace } from './page-viewport.ts';
import { setTabLabelMin, TAB_MIN_PX } from './tab-fit.ts';

export type Host = {
  readonly app: HTMLElement;
  readonly bar: HTMLElement;
  readonly root: HTMLElement;
  readonly layer: HTMLElement;
  readonly hints: ReturnType<typeof createLinkHints>;
  /** The bar's ×; the controller says which tab it closes. */
  readonly closeTab: BarClose;
  /** Applies the UI scale, the tab bar scale, the fixed tab width and the reading sizes. */
  look(s: Settings): void;
  dispose(): void;
};

export function createHost(): Host {
  const bar = h('header', { class: 'bar' });
  const root = h('div', { class: 'wm' });
  const layer = h('div', { class: 'layer' });
  const app = h('div', { class: 'app' }, bar, h('div', { class: 'stage' }, root, layer));
  const hints = createLinkHints(bar, root, layer);
  let clicks = 1;
  // Safari 26 blurs whatever lies under the status bar unless a fixed, opaque element holds that edge; with tile tabs
  // at the bottom (a phone's default, as the bar) a tile's text lay there (Post 268663). This covers only the inset.
  document.body.append(app, h('div', { class: 'top-edge', 'aria-hidden': 'true' }));
  const offPage = keepPageInPlace(app);
  // Both positions are chosen once here: CSS and popovers read the `bar-bottom` and `tabs-bottom` classes, not their
  // own media query. A phone is the width the bar's phone layout already uses (480px): by default the bar is at the
  // bottom there and at the top on wider screens, and tile tab bars go where the bar is (owner, Post 258471).
  const phone = matchMedia('(max-width: 480px)');
  let at: Pick<Settings, 'barAt' | 'tabsAt'> = { barAt: 'device', tabsAt: 'bar' };
  const place = (): void => {
    const barDown = at.barAt === 'bottom' || (at.barAt === 'device' && phone.matches);
    app.classList.toggle('bar-bottom', barDown);
    app.classList.toggle('tabs-bottom', at.tabsAt === 'bottom' || (at.tabsAt === 'bar' && barDown));
  };
  phone.addEventListener('change', place);
  return {
    app,
    bar,
    root,
    layer,
    hints,
    closeTab: createBarClose(() => clicks),
    look(s) {
      clicks = s.closeClicks;
      at = { barAt: s.barAt, tabsAt: s.tabsAt };
      place();
      setTabLabelMin(s.tabWidth);
      const st = document.documentElement.style;
      st.setProperty('--scale', String(s.uiScale));
      st.setProperty('--tab-scale', String(s.tabScale));
      st.setProperty('--tab-w', s.tabWidth ? `${s.tabWidth}px` : 'auto');
      // One width for every tab; on a phone a bar without room narrows them all alike, to TAB_MIN_PX, then scrolls.
      st.setProperty('--tab-flex', s.tabWidth ? `0 1 ${s.tabWidth}px` : 'none');
      st.setProperty('--tab-min', s.tabWidth ? `${Math.min(s.tabWidth, TAB_MIN_PX)}px` : 'auto');
      st.setProperty('--text', `${s.textSize}px`);
      st.setProperty('--avatar', `${s.avatarSize}px`);
      st.setProperty('--media-h', `${s.mediaHeight}px`);
      st.setProperty('--fold', String(s.foldLines));
      if (s.noteButtons) delete document.documentElement.dataset.buttons;
      else document.documentElement.dataset.buttons = 'off';
      if (s.theme === 'system') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = s.theme;
    },
    dispose: () => (
      hints.close(), offPage(), phone.removeEventListener('change', place), app.remove()
    ),
  };
}
