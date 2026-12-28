import * as L from 'lava89-tiles';
import { parseLayout } from 'lava89-tiles';
import { resolveNappletOpen } from '../napplets/napplet-open-target.ts';
import { toast } from '../views/parts.ts';
import { kindOf, type OpenOpts, viewOf } from '../views/registry.ts';
import { aimClose, closingTile } from './bar-close.ts';
import { type ClosedTab, createClosed } from './closed.ts';
import { tileCommands } from './commands.ts';
import { createComposeNavigation } from './compose-navigation.ts';
import type { Wm } from './controller-api.ts';
import { mountControllerKeys } from './controller-keys.ts';
import { createDuplicateCleanup } from './duplicate-cleanup.ts';
import { createFinder } from './finder.ts';
import type { Host } from './host.ts';
import { NEW_TAB } from './launcher.ts';
import { launcherFor } from './launcher-pick.ts';
import { createLayoutGesture } from './layout-gesture.ts';
import { openMenu } from './menus.ts';
import { createNewTab } from './new-tab.ts';
import { createOpener } from './open-tab.ts';
import { type BaseEnv, createOwnViews, focusControl } from './own-views.ts';
import { aboutTab, paneMenu } from './pane-menu.ts';
import { FAMILY, presetOf } from './presets.ts';
import { type Rendered, renderLayout } from './render.ts';
import { placeViews } from './render-views.ts';
import { createResets } from './reset.ts';
import { resized, startResize } from './resize.ts';
import type { Space } from './spaces.ts';
import { createTabDrag } from './tab-drag.ts';
import { tabMove } from './tab-move.ts';
import { openTabSearch, searchButton, type TabFinder } from './tab-search.ts';
import { createTouch } from './touch.ts';

export type { Wm } from './controller-api.ts';

export function createWmController(
  env: BaseEnv,
  host: Host,
  at: Space,
  family = FAMILY,
  other?: Pick<TabFinder, 'tabs' | 'show' | 'commands'>,
): Wm {
  const preset = (): L.LayoutNode => presetOf(at.index, undefined, family);
  const known = { has: (tab: string): boolean => kindOf(tab) === NEW_TAB || Boolean(viewOf(tab)) };
  const load = (value: unknown): L.LayoutNode | null => {
    const saved = value === undefined ? preset() : parseLayout(value);
    return saved && L.retainViews(saved, known);
  };
  let root: L.LayoutNode = load(at.stored) ?? preset();
  let rendered: Rendered | undefined;
  let disposed = false;
  const gesture = at.gesture ?? createLayoutGesture();
  const paneEls = () => rendered?.panes;
  const tabDrag = createTabDrag(host.layer, paneEls, gesture);
  const touchChanged = (): void => {
    host.hints.close();
    post.check(), showClose();
  };
  const showClose = () => aimClose(host.closeTab, closingTile(root, cur()), own.title, close);
  const touch = createTouch(() => root, host.root, paneEls, touchChanged, at.focus, at.saveFocus);
  const closed = createClosed(`${family}${at.index}`);
  const retire = (view: string): ClosedTab | undefined => {
    const { id = '', tabs = [] } = L.paneOfView(root, view) ?? {};
    const state = own.retire(view);
    if (kindOf(view) === NEW_TAB) return;
    return closed.push({ kind: kindOf(view), state, pane: id, index: tabs.indexOf(view) });
  };
  const reopen = (): void => {
    const c = closed.pop();
    const p = L.panes(root).find((x) => x.id === c?.pane) ?? cur();
    if (!c || !p) return;
    const tab = own.fresh(c.kind, used(), c.state);
    set(L.moveView(root, tab, p.id, 'center', Math.min(Math.max(c.index, 0), p.tabs.length)));
    show(tab);
  };
  const cur = (): L.PaneNode | undefined => {
    const panes = L.panes(root);
    return panes.find((x) => x.id === touch.id()) ?? panes[0];
  };
  const show = (tab: string, focus: 'view' | 'scroll' | 'none' = 'view'): void => {
    const p = L.paneOfView(root, tab);
    if (!p || post.press(tab)) return;
    const next = L.front(root, tab);
    if (next !== root) set(next);
    touch.mark(p.id);
    if (focus !== 'none') own.focus(tab, undefined, focus === 'scroll');
  };
  const used = () => new Set(L.views(root));
  const set = (next: L.LayoutNode | null, save = true): void => {
    root = next ?? L.pane([own.fresh(NEW_TAB, new Set())]);
    opener.sync(used());
    render();
    if (save) at.save(root);
    resets.check();
  };
  const close = (view: string): void => {
    const p = L.paneOfView(root, view);
    const i = p?.tabs.indexOf(view) ?? -1;
    const from = opener.origin(view);
    const back = p?.active === view && from && p.tabs.includes(from.view);
    const prior = back
      ? from.view
      : p?.active === view
        ? (p.tabs[i + 1] ?? p.tabs[i - 1])
        : undefined;
    retire(view);
    const next = L.removeView(root, view);
    set(next && prior ? L.activate(next, prior) : next);
    if (back && from.el?.isConnected) from.el.focus({ preventScroll: true });
  };
  const openFrom = (from: string) => (kind: string, state?: object, opts?: OpenOpts) =>
    opener.from(from)(kind, state, opts);
  const reportLink = (text: string): void => void toast(host.layer, text);
  const launcher = launcherFor({
    engine: env.engine,
    el: (tab) => own.el(tab),
    has: (tab) => Boolean(L.paneOfView(root, tab)),
    live: () => !disposed,
    report: reportLink,
    replace: (tab, kind, state) => set(L.replaceView(root, tab, own.fresh(kind, used(), state))),
    openNapplet: (tab, state) => openFrom(tab)('napplet', state),
    close: (tab) => close(tab),
  });
  const own = createOwnViews(
    env,
    `${family}${at.index}`,
    launcher,
    (tab, title) => {
      const pick = rendered?.el.querySelector(`.tab[data-view="${tab}"] > .tab-pick`);
      const span = pick?.querySelector(':scope > span');
      if (span) span.textContent = title;
      pick?.setAttribute('aria-label', title);
      pick?.parentElement?.setAttribute('title', own.tooltip(tab));
      showClose();
    },
    openFrom,
    close,
    at.taken,
  );
  const post = createComposeNavigation(host, {
    root: () => root,
    cur,
    view: own.el,
    layerClosed: () => (host.hints.close(), own.stash(), own.sync(used())),
    back: (tab) => show(tab, 'none'),
  });
  const opener = createOpener({
    root: () => root,
    touched: touch.id,
    touch: touch.set,
    set,
    show,
    resolveNapplet: (state, signal) => resolveNappletOpen(env.engine, state, signal),
    own,
  });
  const resetParts = { root: () => root, set, own, closed, live: () => !disposed };
  const resets = createResets(resetParts, host.layer);
  const newTab = createNewTab(tabDrag, {
    root: () => root,
    current: cur,
    fresh: () => own.fresh(NEW_TAB, used()),
    set,
    focus: own.focus,
    show,
  });
  const ctx = {
    title: own.title,
    tooltip: own.tooltip,
    person: own.person,
    onTabClick: (view: string, focus?: boolean) =>
      void (focus ? show(view, 'scroll') : post.press(view) || set(L.front(root, view))),
    onTabDown(view: string, e: PointerEvent) {
      const source = L.paneOfView(root, view);
      if (!source) return;
      tabDrag.start(e, ctx.title(view), {
        ...tabMove(() => root, view, source.id, set),
        onClick: () => ctx.onTabClick(view),
      });
    },
    onClose: close,
    closeClicks: () => env.settings.get().closeClicks,
    onNewTab(p: L.PaneNode) {
      touch.mark(p.id);
      newTab.open(p);
    },
    tileMenu: (p: L.PaneNode) =>
      paneMenu(p, {
        add: () => newTab.open(p),
        grabTab: newTab.grab,
        zoom: !L.lone(root) ? (to) => ctx.onZoom(p, to) : undefined,
        canFold: ctx.canFold(p),
        setVertical: (on) => set(L.setVerticalTabs(root, p.id, on)),
        own: [...own.menu(p.active), ...aboutTab(p.active, opener.from(p.active))],
        reopen: closed.size() ? reopen : undefined,
        close: () => (p.tabs.forEach(retire), set(L.closePane(root, p.id))),
      }),
    onPaneMenu: (p: L.PaneNode, button: HTMLElement) =>
      openMenu(host.layer, button, ctx.tileMenu(p)),
    onZoom(p: L.PaneNode, zoom?: L.Zoom) {
      if (!zoom && post.press(p.active)) return;
      set(L.zoomPane(root, p.id, zoom));
      touch.mark(p.id);
      if (zoom !== 'min') own.focus(p.active);
    },
    canFold: (p: L.PaneNode) => L.canFold(root, p.id),
    onHandleDown(s: L.SplitNode, index: number, e: PointerEvent, cells: HTMLElement[]) {
      startResize(e, s, index, cells, gesture, (sizes) => {
        const next = resized(root, s, sizes);
        if (next !== root) set(next);
      });
    },
  };
  function render(): void {
    if (disposed) return;
    host.hints.close();
    own.stash();
    const active = document.activeElement as HTMLElement | null;
    const focused = host.root.contains(active) ? active : null;
    const front = (L.filled(root) ?? cur())?.active;
    const revealLauncher = front && kindOf(front) === NEW_TAB && !own.mounted(front)?.isConnected;
    const previous = rendered;
    rendered = renderLayout(root, ctx);
    placeViews(host.root, root, own, previous, rendered);
    tabDrag.redraw();
    own.sync(used());
    touch.mark(touch.id());
    if (revealLauncher) own.focus(front);
    else if (focused?.isConnected && !host.root.contains(document.activeElement))
      focused.focus({ preventScroll: true });
  }
  const offStore = at.watch((value) => {
    const next = load(value);
    if (next && !disposed && JSON.stringify(next) !== JSON.stringify(root)) set(next, false);
  });
  const finder = createFinder({
    engine: env.engine,
    root: () => root,
    cur,
    anchor: () => rendered?.panes.get(cur()?.id ?? '')?.querySelector('.strip') ?? host.root,
    title: own.title,
    other,
    show,
    open: (from, kind, state) => opener.from(from)(kind, state),
    report: reportLink,
    live: () => !disposed,
    front: () => own.el(cur()?.active ?? ''),
    commands: (p = cur()) => (p ? tileCommands(ctx.tileMenu(p), () => close(p.active)) : []),
    newTab: () => newTab.open(),
  });
  const compose = (): void => post.compose(finder, env.settings.get().composeNew);
  const offKeys = mountControllerKeys({
    root: () => root,
    current: cur,
    set,
    show,
    newTab: () => newTab.open(undefined, true),
    zoom: ctx.onZoom,
    close,
    reopen,
    open: openFrom,
    compose,
    search: () => openTabSearch(host.layer, finder, searchButton(host.bar)),
    host: host.app,
    jjEnabled: () => env.settings.get().jjEscape,
  });
  render();
  at.save(root, true);
  return {
    launch: opener.launch,
    ...createDuplicateCleanup(resetParts, own.title),
    open: (kind, state) => openFrom(kind === 'napplet' ? (cur()?.active ?? '') : '')(kind, state),
    drop(kind) {
      for (const v of L.views(root)) if (kindOf(v) === kind) close(v);
    },
    go(kind, focus) {
      const there = L.views(root).find((v) => kindOf(v) === kind);
      there ? show(there) : openFrom('')(kind);
      if (focus) focusControl(() => own.el(there ?? cur()?.active ?? ''), focus);
    },
    compose,
    grabNewTab: newTab.grab,
    reset: (undoable) => resets.reset(preset(), undoable),
    search: (at) => openTabSearch(host.layer, finder, at),
    show,
    dispose() {
      disposed = true;
      gesture.cancel();
      host.hints.close();
      tabDrag.dispose();
      post.dispose();
      opener.sync(new Set());
      resets.dispose();
      offStore();
      offKeys();
      touch.dispose();
      own.dispose();
      host.root.replaceChildren();
    },
  };
}
