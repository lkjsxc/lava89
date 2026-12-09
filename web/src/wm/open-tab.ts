// Opening a tab from another: in the same tile right after it, split off to the right (Shift), or behind. Nothing
// ever opens in another tile by itself (owner, 2026-11-22), and closing a tab still in front brings back the one it
// was opened from. A quote is written in the Post tab (docs/design.md, Writing): an open Post tab that holds nothing
// takes it; otherwise a new Post tab opens right after the tab that was being read.
import { sameNapplet } from '../napplets/napplet-open-target.ts';
import type { NappletTab } from '../napplets/napplet-tab-target.ts';
import { kindOf, type OpenOpts, viewOf } from '../views/registry.ts';
import * as L from './layout.ts';
import type { OwnViews } from './own-views.ts';

export type OpenParts = {
  root(): L.LayoutNode;
  /** The tile last pressed, focused or opened into. */
  touched(): string;
  touch(paneId: string): void;
  set(next: L.LayoutNode): void;
  show(tab: string): void;
  resolveNapplet?(state: NappletTab, signal: AbortSignal): Promise<NappletTab>;
  readonly own: Pick<OwnViews, 'fresh' | 'held' | 'unmount' | 'revive'>;
};
export type Opener = {
  launch(kind: string, state?: object): void;
  from(from: string): (kind: string, state?: object, opts?: OpenOpts) => void;
  /** The tab `tab` was opened from, and what gets the keyboard back; asked once, as it closes. */
  origin(tab: string): Origin | undefined;
  /** Release origins when either end leaves the workspace. */
  sync(open: ReadonlySet<string>): void;
};
type Origin = { readonly view: string; readonly el?: HTMLElement };

/** The one item a tab of `kind` is about, for the kinds that name one: a note or article, a person, a hashtag, a
 * channel, a zap's target. Other kinds (lists, Settings, Post) have no such item and always open. */
function itemOf(kind: string, state?: object): string | undefined {
  const s = (state ?? {}) as Record<string, unknown>;
  const key = (field: string): string | undefined =>
    typeof s[field] === 'string' && s[field] ? `${kind}:${field}:${s[field]}` : undefined;
  if (kind === 'thread') return key('id') ?? key('ref');
  if (kind === 'profile') return key('pubkey');
  if (kind === 'channel') return key('id');
  if (kind === 'zap') return key('zapTarget');
  if (kind === 'hashtag' && typeof s.tag === 'string' && s.tag)
    return `hashtag:${s.tag.toLowerCase()}`;
  return undefined;
}

export function createOpener(p: OpenParts): Opener {
  const origins = new Map<string, Origin>(); // bound: one per open tab whose source is still open
  const open = (from: string, kind: string, state?: object, opts: OpenOpts = {}): void => {
    const root = p.root();
    const panes = L.panes(root);
    const t = L.paneOfView(root, from) ?? panes.find((x) => x.id === p.touched()) ?? panes[0];
    if (!t || !viewOf(kind)) return;
    // An item that already has a tab is brought to the front there, never opened twice (owner Post 195876,
    // 2026-12-10); a press that would open it behind has nothing to do.
    const want = itemOf(kind, state);
    const existing =
      want && L.views(root).find((view) => itemOf(kindOf(view), p.own.held(view)) === want);
    if (existing) {
      if (opts.background) return;
      if (kind === 'thread' && (state as { reply?: boolean }).reply) {
        p.own.unmount(existing); // mounted again with its reply field wanted
        p.own.revive(existing, { ...p.own.held(existing), reply: true });
      }
      p.set(L.front(root, existing));
      p.show(existing);
      return;
    }
    const tab = p.own.fresh(
      kind,
      new Set(L.views(root)),
      kind === 'zap' ? { ...state, zapFrom: from } : state,
    );
    p.touch(t.id);
    if (opts.split) return p.set(L.addView(root, t.id, tab, 'right'));
    const at = t.tabs.includes(from) ? t.tabs.indexOf(from) + 1 : t.tabs.length;
    const next = L.moveView(root, tab, t.id, 'center', at);
    origins.set(tab, { view: from, el: opts.from });
    p.set(opts.background ? L.activate(next, t.active) : L.front(next, tab));
  };
  // One finite identity lookup per reference, cancelled when its source leaves the workspace.
  const pending = new Map<string, { from: string; job: AbortController }>();
  const openNapplet = (from: string, state: NappletTab, opts?: OpenOpts): void => {
    const running = () => L.views(p.root()).filter((view) => kindOf(view) === 'napplet');
    const existing = (next: NappletTab) =>
      running().find((view) => sameNapplet(p.own.held(view), next));
    const focusOrOpen = (next: NappletTab): void => {
      const tab = existing(next);
      if (tab) p.show(tab);
      else open(from, 'napplet', next, opts);
    };
    const resolve = p.resolveNapplet;
    if (!resolve || !state.ref || existing(state)) return focusOrOpen(state);
    const key = state.ref.toLowerCase();
    if (pending.has(key) || pending.size >= 8) return;
    const job = new AbortController();
    const { signal } = job;
    pending.set(key, { from, job });
    const identify = async (): Promise<void> => {
      const next = await resolve(state, signal);
      if (signal.aborted || existing(next)) {
        if (!signal.aborted) focusOrOpen(next);
        return;
      }
      // An unopened legacy layout can have a relay-hinted reference without a saved address.
      for (const view of running()) {
        const held = p.own.held(view) as NappletTab;
        if (!next.address || held.address || !held.ref) continue;
        const target = await resolve(held, signal);
        if (signal.aborted) return;
        if (
          sameNapplet(target, next) &&
          sameNapplet(p.own.held(view), held) &&
          running().includes(view)
        )
          return p.show(view);
      }
      focusOrOpen(next);
    };
    void identify()
      .catch(() => {
        if (!signal.aborted) focusOrOpen(state);
      })
      .finally(() => pending.delete(key));
  };
  // A view that sends the reader to one entry of Settings goes to the Settings already open, not a second one; its
  // search is cleared so that the entry is there.
  const intoSettings = (from: string, state: object, opts?: OpenOpts): void => {
    const open1 = L.views(p.root()).find((v) => kindOf(v) === 'settings');
    if (!open1 || opts?.split) return open(from, 'settings', state, opts);
    p.own.unmount(open1);
    p.own.revive(open1, { ...p.own.held(open1), search: '', ...state });
    p.set(L.front(p.root(), open1));
    p.show(open1);
  };
  const fromTab = (from: string, kind: string, state?: object, opts?: OpenOpts): void => {
    if (kind === 'napplet' && state) return openNapplet(from, state, opts);
    if (kind === 'settings' && state && 'at' in state) return intoSettings(from, state, opts);
    open(from, kind, state, opts);
  };
  const blankPost = (s: { text?: string; media?: unknown[]; quote?: unknown; replyTo?: unknown }) =>
    !String(s.text ?? '').trim() &&
    !(Array.isArray(s.media) && s.media.length) &&
    !s.quote &&
    !s.replyTo;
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
    launch(kind, state) {
      const panes = L.panes(p.root());
      const from =
        kind === 'napplet'
          ? ((panes.find((pane) => pane.id === p.touched()) ?? panes[0])?.active ?? '')
          : '';
      fromTab(from, kind, state);
    },
    from: (from) => (kind, state, opts) =>
      kind === 'compose' && state && ('quote' in state || 'text' in state) && !opts?.split
        ? intoPost(from, state, opts ?? {})
        : fromTab(from, kind, state, opts),
    sync(open) {
      for (const [tab, from] of origins)
        if (!open.has(tab) || !open.has(from.view)) origins.delete(tab);
      for (const { from, job } of pending.values())
        if (!open.size || (from && !open.has(from))) job.abort();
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
