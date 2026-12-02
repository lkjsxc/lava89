// Opening a tab from another: in the same tile right after it, split off to the right (Shift), or behind. Nothing
// ever opens in another tile by itself (owner, 2026-11-22), and closing a tab still in front brings back the one it
// was opened from. A quote is written in the Post tab (docs/design.md, Writing): an open Post tab that holds nothing
// takes it; otherwise a new Post tab opens right after the tab that was being read.
import { kindOf, type OpenOpts, viewOf } from '../views/registry.ts';
import { blankPost, type LaunchState, matchLaunch } from './launch-tab.ts';
import * as L from './layout.ts';
import type { OwnViews } from './own-views.ts';

export type OpenParts = {
  root(): L.LayoutNode;
  /** The tile last pressed, focused or opened into. */
  touched(): string;
  touch(paneId: string): void;
  set(next: L.LayoutNode): void;
  show(tab: string): void;
  readonly own: Pick<OwnViews, 'fresh' | 'held' | 'unmount' | 'revive'>;
};
export type Opener = {
  launch(kind: string, state?: LaunchState, preferred?: string): void;
  from(from: string): (kind: string, state?: object, opts?: OpenOpts) => void;
  /** The tab `tab` was opened from, and what gets the keyboard back; asked once, as it closes. */
  origin(tab: string): Origin | undefined;
  /** Release origins when either end leaves the workspace. */
  sync(open: ReadonlySet<string>): void;
};
type Origin = { readonly view: string; readonly el?: HTMLElement };

export function createOpener(p: OpenParts): Opener {
  const origins = new Map<string, Origin>(); // bound: one per open tab whose source is still open
  const open = (
    from: string,
    kind: string,
    state?: object,
    opts: OpenOpts = {},
    preferred?: string,
  ): void => {
    const root = p.root();
    const panes = L.panes(root);
    const t = L.paneOfView(root, from) ?? panes.find((x) => x.id === p.touched()) ?? panes[0];
    if (!t || !viewOf(kind)) return;
    if (
      kind === 'zap' &&
      typeof (state as { zapTarget?: unknown } | undefined)?.zapTarget === 'string'
    ) {
      const target = (state as { zapTarget: string }).zapTarget;
      const existing = L.views(root).find(
        (view) =>
          kindOf(view) === 'zap' &&
          (p.own.held(view) as { zapTarget?: string }).zapTarget === target,
      );
      if (existing) {
        p.set(L.front(root, existing));
        p.show(existing);
        return;
      }
    }
    const tab = p.own.fresh(
      kind,
      new Set(L.views(root)),
      kind === 'zap' ? { ...state, zapFrom: from } : state,
      preferred,
    );
    p.touch(t.id);
    if (opts.split) return p.set(L.addView(root, t.id, tab, 'right'));
    const at = t.tabs.includes(from) ? t.tabs.indexOf(from) + 1 : t.tabs.length;
    const next = L.moveView(root, tab, t.id, 'center', at);
    origins.set(tab, { view: from, el: opts.from });
    p.set(opts.background ? L.activate(next, t.active) : L.front(next, tab));
  };
  // A quote, or a visitor's text carried through sign-in, goes into a blank Post when there is one.
  const intoPost = (from: string, state: object, opts: OpenOpts): void => {
    const posts = L.views(p.root()).filter((v) => kindOf(v) === 'compose');
    const free = posts.find((v) => blankPost(p.own.held(v)));
    if (!free) return open(from, 'compose', state, opts);
    p.own.unmount(free); // it writes what it held, and is mounted again with the quote
    p.own.revive(free, { ...p.own.held(free), ...state });
    p.set(L.front(p.root(), free));
    p.show(free);
  };
  return {
    launch(kind, state, preferred) {
      const root = p.root();
      // Prefer already-front tabs, particularly when another device has several
      // unhydrated composers and their private draft targets are unknown.
      const panes = L.panes(root);
      const tabs = [...new Set([...panes.map((pane) => pane.active), ...L.views(root)])];
      const match = matchLaunch(tabs, kind, state, p.own.held, preferred);
      const from =
        kind === 'napplet'
          ? ((panes.find((pane) => pane.id === p.touched()) ?? panes[0])?.active ?? '')
          : '';
      if (!match) return open(from, kind, state, {}, preferred);
      if (match.seed) {
        p.own.unmount(match.tab);
        p.own.revive(match.tab, { ...p.own.held(match.tab), ...state });
        p.set(root); // redraw the hydrated view; the unchanged layout is not a local edit
      }
      p.show(match.tab);
    },
    from: (from) => (kind, state, opts) =>
      kind === 'compose' && state && ('quote' in state || 'text' in state) && !opts?.split
        ? intoPost(from, state, opts ?? {})
        : open(from, kind, state, opts),
    sync(open) {
      for (const [tab, from] of origins)
        if (!open.has(tab) || !open.has(from.view)) origins.delete(tab);
    },
    origin(tab) {
      const from = origins.get(tab);
      origins.delete(tab);
      if (from || kindOf(tab) !== 'zap') return from;
      const { zapFrom } = p.own.held(tab) as { zapFrom?: string };
      return typeof zapFrom === 'string' ? { view: zapFrom } : undefined;
    },
  };
}
