// The tabs of one controller: lazily mounted per tab id, renamed by their view, dropped when closed. Every lava89
// view is an "own view" (there are no native elements to project). A view's element is its own scroller, and its
// scroll position survives the re-renders that detach it.

import type { Author } from '../engine/protocol.ts';
import { t } from '../shared/i18n.ts';
import { knownPeople } from '../shared/people.ts';
import { createSignal, type Signal } from '../shared/signal.ts';
import {
  dropViewState,
  loadViewState,
  restoreViewState,
  saveViewSlice,
  saveViewState,
  snapshotViewState,
} from '../shared/view-state.ts';
import { eventJsonTitle } from '../views/event-json.ts';
import { menuItems, shareMenu } from '../views/feed-share.ts';
import { freshTab, kindOf, type ViewEnv, viewOf } from '../views/registry.ts';
import { type Launcher, type LauncherApi, mountLauncher, NEW_TAB } from './launcher.ts';
import type { MenuItem } from './menus.ts';
import { startState } from './presets.ts';

type Mounted = {
  el: HTMLElement;
  dispose(): void;
  launcher?: Launcher;
  visible: Signal<boolean>;
  top: number;
  menus: Map<string, () => readonly MenuItem[]>; // bound: a view's few parts
};
export type OwnViews = {
  /** Element of a tab (mounted on first use). */
  el(tab: string): HTMLElement | undefined;
  mounted(tab: string): HTMLElement | undefined;
  title(tab: string): string;
  tooltip(tab: string): string;
  /** The person a profile-scoped tab (their Home, a profile, a following list) is about, once known. */
  person(tab: string): Author | undefined;
  /** What the tab adds to its tile's menu. */
  menu(tab: string): readonly MenuItem[];
  /** A tab id for another instance of `kind`, with no state left over from a closed one; `state` is what it starts with. */
  fresh(kind: string, used: ReadonlySet<string>, state?: object): string;
  /** Gives a tab id back the state a retired tab left (an undone reset), before it is drawn again; false when the
   * device had no room to keep it. */
  revive(tab: string, state?: object): boolean;
  /** Unmounts a tab that is being closed and returns the state it leaves, so it can be opened again as it was. */
  retire(tab: string): object;
  /** Takes a tab off the page; what it held, and wrote as it went, stays stored (a render mounts it again). */
  unmount(tab: string): void;
  /** What a tab holds in storage now, its input and outboxes included. */
  held(tab: string): object;
  /** Forgets what a tab held, once it is kept elsewhere. */
  drop(tab: string): void;
  /** Before a render: remembers where every mounted view is scrolled. */
  stash(): void;
  /** After a render: unmounts closed tabs, restores scroll positions, tells views whether they are in front. */
  sync(open: ReadonlySet<string>): void;
  focus(tab: string, byKey?: boolean, activateScroll?: boolean): void;
  dispose(): void;
};
/** After the next frame, the keyboard to the control `[data-f=f]` inside what `el` gives (a tab just shown). */
export const focusControl = (el: () => HTMLElement | undefined, f: string): void =>
  void requestAnimationFrame(() => el()?.querySelector<HTMLElement>(`[data-f="${f}"]`)?.focus());
export type BaseEnv = Omit<
  ViewEnv,
  'instance' | 'setTitle' | 'open' | 'visible' | 'close' | 'menu'
>;

export function createOwnViews(
  env: BaseEnv,
  family: string,
  launcher: (tab: string) => LauncherApi,
  onTitle: (tab: string, title: string) => void,
  open: (from: string) => ViewEnv['open'],
  close: (tab: string) => void,
  taken: () => readonly string[] = () => [],
): OwnViews {
  const mounts = new Map<string, Mounted>(); // bound: one per open tab
  const titles = new Map<string, string>(); // bound: one per open tab
  const instance = (tab: string): string => `${family}:${tab}`;
  const revive = (tab: string, state?: object): boolean => {
    dropViewState(instance(tab));
    titles.delete(tab);
    return !state || restoreViewState(instance(tab), state);
  };
  /** A default's tab that starts with something of its own (lkjsxc's Home, the phone's Home with notifications)
   * holds it before it is first drawn or listed; what the reader changed since stays as they left it. */
  const seed = (tab: string): void => {
    const start = startState(tab);
    if (!start) return;
    const held = loadViewState<Record<string, unknown>>(instance(tab));
    if (Object.keys(start).some((key) => held[key] === undefined))
      saveViewState(instance(tab), { ...start, ...held });
  };
  const unmount = (tab: string): void => {
    const m = mounts.get(tab);
    m?.dispose(); // a view writes what it still held (its reading position) as it goes
    m?.el.remove();
    mounts.delete(tab);
  };
  const titleOf = (tab: string): string => {
    if (kindOf(tab) === 'event-json') {
      const { id } = loadViewState<{ id: string }>(instance(tab));
      if (id && /^[0-9a-f]{64}$/.test(id)) return eventJsonTitle(id);
    }
    if (kindOf(tab) === NEW_TAB) return t('tab.new');
    const def = viewOf(tab);
    if (def && !titles.has(tab)) {
      seed(tab); // a tab is named before it is drawn
      // A view's saved state may carry the title it last set (a person's name, a hashtag).
      const saved = loadViewState<{ title: string }>(instance(tab)).title;
      titles.set(tab, typeof saved === 'string' && saved ? saved : t(def.title));
    }
    return titles.get(tab) ?? tab;
  };
  return {
    mounted: (tab) => mounts.get(tab)?.el,
    el(tab) {
      const def = viewOf(tab);
      const isNew = kindOf(tab) === NEW_TAB;
      if (!def && !isNew) return undefined;
      let m = mounts.get(tab);
      if (!m) {
        seed(tab);
        // The tab bar owns the focus target. This native scroller still accepts programmatic focus.
        const el = document.createElement('section');
        el.className = 'view';
        el.dataset.kind = kindOf(tab);
        el.tabIndex = -1;
        const visible = createSignal(false);
        if (isNew) {
          const l = mountLauncher(el, launcher(tab), instance(tab), env.engine);
          m = { el, dispose: l.dispose, launcher: l, visible, top: 0, menus: new Map() };
        } else {
          const setTitle = (title: string): void => {
            if (titles.get(tab) === title) return;
            titles.set(tab, title);
            onTitle(tab, title);
          };
          const made: Mounted = { el, dispose: () => undefined, visible, top: 0, menus: new Map() };
          const dispose = def?.mount(el, {
            ...env,
            engine: {
              ...env.engine,
              // People lookups supply names and suggestions for the view's main subscription.
              open: (q, handlers, owner, options) =>
                env.engine.open(
                  q,
                  handlers,
                  owner ?? (q.source === 'people' ? undefined : el),
                  options,
                ),
            },
            instance: instance(tab),
            setTitle,
            visible,
            open: open(tab),
            close: () => close(tab),
            menu: (items, part = '') => void made.menus.set(part, items),
          });
          if (dispose) made.dispose = dispose;
          m = made;
        }
        const scroll =
          loadViewState<{ scroll: Record<string, number | { top: number; left: number }> }>(
            instance(tab),
          ).scroll ?? {};
        // Hydrate each scroll axis once; later mutations must respect deliberate position changes.
        // Weak entries also allow replacement child scrollers to restore their saved position.
        const restoredTop = new WeakSet<HTMLElement>();
        const restoredLeft = new WeakSet<HTMLElement>();
        const restore = (): void => {
          for (const [selector, position] of Object.entries(scroll)) {
            if (selector === 'self' && el.matches('.feed:not(.chans)')) continue;
            const node = selector === 'self' ? el : el.querySelector<HTMLElement>(selector);
            if (node) {
              const top = typeof position === 'number' ? position : position.top;
              const left = typeof position === 'number' ? 0 : position.left;
              if (!restoredTop.has(node) && node.scrollHeight > node.clientHeight) {
                restoredTop.add(node);
                node.scrollTop = top;
              }
              if (!restoredLeft.has(node) && node.scrollWidth > node.clientWidth) {
                restoredLeft.add(node);
                node.scrollLeft = left;
              }
            }
          }
        };
        const observer = new ResizeObserver(restore);
        observer.observe(el);
        const content = new MutationObserver(restore);
        content.observe(el, { childList: true, subtree: true });
        const scrolled = (e: Event): void => {
          const target = e.target as HTMLElement;
          const selector =
            target === el
              ? 'self'
              : target.matches('.stab-wrap, .sbox, textarea')
                ? target.matches('textarea')
                  ? 'textarea'
                  : target.matches('.sbox')
                    ? `[data-entry="${target.closest<HTMLElement>('[data-entry]')?.dataset.entry}"] .sbox`
                    : `.${target.classList[0]}`
                : '';
          if (!selector || !el.isConnected || !visible.get()) return;
          if (selector === 'self' && el.matches('.feed:not(.chans)')) return;
          restoredTop.add(target);
          restoredLeft.add(target);
          scroll[selector] = { top: target.scrollTop, left: target.scrollLeft };
          saveViewSlice(instance(tab), 'scroll', scroll);
        };
        el.addEventListener('scroll', scrolled, true);
        const disposeView = m.dispose;
        m.dispose = () => {
          observer.disconnect();
          content.disconnect();
          el.removeEventListener('scroll', scrolled, true);
          disposeView();
        };
        m.top = typeof scroll.self === 'number' ? scroll.self : (scroll.self?.top ?? 0);
        mounts.set(tab, m);
      }
      return m.el;
    },
    person(tab) {
      const { ref, pubkey } = loadViewState<{ ref: string; pubkey: string }>(instance(tab));
      const known = knownPeople().find((x) => x.npub === ref || x.pubkey === (pubkey ?? ref));
      // Not yet known: a letter in the face's colour, from the title the tab holds.
      return known ?? (pubkey ? { pubkey, npub: '', name: titles.get(tab) ?? '' } : undefined);
    },
    tooltip(tab) {
      if (kindOf(tab) === 'event-json') {
        const { id } = loadViewState<{ id: string }>(instance(tab));
        if (id && /^[0-9a-f]{64}$/.test(id)) return id;
      }
      return titleOf(tab);
    },
    title: titleOf,
    menu: (tab) => shareMenu(env, viewOf(tab), instance(tab), menuItems(mounts.get(tab)?.menus)),
    fresh(kind, used, state) {
      const tab = freshTab(kind, new Set([...used, ...taken()]));
      revive(tab, state);
      return tab;
    },
    revive,
    retire(tab) {
      unmount(tab);
      const state = snapshotViewState(instance(tab));
      dropViewState(instance(tab));
      return state;
    },
    unmount,
    held: (tab) => snapshotViewState(instance(tab)),
    drop(tab) {
      dropViewState(instance(tab));
      titles.delete(tab);
    },
    stash() {
      for (const m of mounts.values()) if (m.el.isConnected && !m.el.hidden) m.top = m.el.scrollTop;
    },
    sync(openTabs) {
      for (const [tab, m] of mounts) {
        if (!openTabs.has(tab)) {
          m.dispose();
          m.el.remove();
          mounts.delete(tab);
          dropViewState(instance(tab));
          continue;
        }
        m.launcher?.update();
        if (m.el.isConnected && !m.el.hidden) {
          if (m.el.scrollTop !== m.top) m.el.scrollTop = m.top;
          m.visible.set(true);
        }
      }
      // Resume the newly shown tab before admitting the old one to the hidden pool.
      for (const m of mounts.values()) {
        if (!m.el.isConnected || m.el.hidden) m.visible.set(false);
      }
      for (const tab of titles.keys()) if (!openTabs.has(tab)) titles.delete(tab);
    },
    focus(tab, byKey, activateScroll) {
      const m = mounts.get(tab);
      if (m?.launcher) m.launcher.focus(byKey);
      else if (m && !m.el.contains(document.activeElement)) m.el.focus({ preventScroll: true });
      // Browser keyboard tools follow a click to its scroll port. Activate the view after the strip's click.
      if (activateScroll && m)
        requestAnimationFrame(() => {
          if (m.el.contains(document.activeElement)) m.el.click();
        });
    },
    dispose() {
      for (const m of mounts.values()) m.dispose();
      mounts.clear();
    },
  };
}
