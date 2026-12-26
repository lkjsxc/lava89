// Everything the WM keeps in storage (`layout:*`: the layouts, and each family's workspace), mirrored in memory.
// A controller therefore starts on its saved layout at once, and switching workspaces never draws a default first.

import { parseLayout, views } from 'lava89-tiles';
import { localPresentation, sharedLayout } from 'lava89-tiles/presentation';
import { LAYOUT_PREFIX, layoutKey } from '../shared/layout-store.ts';
import { kv } from '../shared/storage.ts';
import { createLayoutGesture, type LayoutGesture } from './layout-gesture.ts';
import { migrateLayout, SECOND_WORKSPACE } from './layout-migration.ts';
import { type LayoutScope, scopedLayoutKeys } from './layout-scope.ts';
import type { Space } from './spaces.ts';

export type WmStore = {
  readonly gesture: LayoutGesture;
  bindOwner(account: string): void;
  get(key: string): unknown;
  /** Commit a layout at the end of a gesture. Preview sizes stay in the DOM. */
  save(key: string, value: unknown): boolean;
  watchChanges(
    fn: (key: string, source: 'edit' | 'initial' | 'storage') => boolean | undefined,
  ): () => void;
  /** `pending`: an edit from this device's journal, whose own page writes the account cache. */
  apply(key: string, value: unknown, pending?: boolean): void;
  space(family: string, index: number): Space;
  /** Forgets every saved layout but those in `keep`, here and in the other browser tabs. */
  reset(keep?: ReadonlySet<string>): void;
  dispose(): void;
};

/** A value as text whatever the order of its keys. */
const canon = (value: unknown): string | undefined =>
  JSON.stringify(value, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
/** Same tiles, tabs and weights; only selection and zoom may differ. */
const sameStructure = (a: unknown, b: unknown): boolean => {
  const left = parseLayout(a);
  const right = parseLayout(b);
  return Boolean(left && right && canon(sharedLayout(left)) === canon(sharedLayout(right)));
};

export function createWmStore(scope?: LayoutScope): WmStore {
  const gesture = createLayoutGesture();
  const keys = scopedLayoutKeys(scope);
  // Bounds: one entry per layout key (families × (workspaces + 1)).
  const values = new Map<string, unknown>();
  const watchers = new Map<string, (value: unknown) => void>();
  const listeners = new Set<Parameters<WmStore['watchChanges']>[0]>();
  const waiting = new Set<string>(); // Only layouts with an active watcher.
  // At most the same bounded set of workspace keys as values. Retrying
  // a refused save of the same bytes must retry the family commit too.
  const refused = new Set<string>();
  let disposed = false;
  let epoch = 0;
  let owner = '';
  const bound = (key: string) =>
    Boolean(owner && key.startsWith('layout:main') && !key.endsWith(':spaces'));
  const cache = (key: string) => `wm:cache:${owner}:${keys.physical(key)}`;
  const commit = (key: string, initial = false) => {
    for (const fn of listeners) if (fn(key, initial ? 'initial' : 'edit') === false) return false;
    return true;
  };

  const migrated = (key: string) => `wm:layoutReady:${keys.physical(key)}`;
  const markReady = (key: string): void => {
    if (key === SECOND_WORKSPACE) kv.set(migrated(key), true);
  };
  const write = (key: string): void => {
    markReady(key);
    if (bound(key)) kv.set(cache(key), values.get(key));
    // Device presentation and the initial layout for a new owner only.
    kv.set(keys.physical(key), values.get(key));
  };
  const save = (key: string, value: unknown, initial = false): boolean => {
    if (!refused.has(key) && canon(value) === canon(values.get(key))) return true;
    values.set(key, value);
    if (waiting.has(key)) return true; // The held divider's release reconciles with the sibling's tree.
    // Commit the complete family before its per-workspace cache can change.
    if (!commit(key, initial && !refused.has(key))) {
      refused.add(key);
      return false;
    }
    refused.delete(key);
    write(key);
    return true;
  };
  const changed = (key: string, value: unknown): void => {
    if (canon(value) === canon(values.get(key))) return;
    if (value === undefined) values.delete(key);
    else values.set(key, value);
    watchers.get(key)?.(value);
  };
  const migrate = (key: string, value: unknown): unknown => {
    if (key.endsWith(':spaces')) return value;
    const parsed = parseLayout(value);
    if (!parsed) return value;
    const next = migrateLayout(
      parsed,
      value,
      key === SECOND_WORKSPACE && kv.get(migrated(key)) !== true,
    );
    if (next === parsed) return value;
    // A queued storage event can already have been superseded by another edit.
    if (canon(kv.get(keys.physical(key))) === canon(value)) kv.set(keys.physical(key), next);
    return next;
  };
  const adopt = (logical: string, value: unknown): void => {
    if (canon(value) === canon(values.get(logical))) return;
    changed(logical, value);
    for (const fn of listeners) fn(logical, 'storage');
  };
  // A same-account page of this device shares its selection through the
  // account cache. Structure still arrives only from the sync coordinator.
  const share = (logical: string | undefined, key: string): void => {
    if (!logical || !bound(logical)) return;
    const current = kv.get(key);
    if (canon(current) === canon(values.get(logical))) return;
    if (!sameStructure(current, values.get(logical))) return;
    const idle = watchers.has(logical) && gesture.beforeApply();
    if (!idle) return changed(logical, current);
    const beforeEpoch = epoch;
    void idle.then(() => !disposed && beforeEpoch === epoch && share(logical, key));
  };
  const off = kv.onChanged((key) => {
    const own = `wm:cache:${owner}:`;
    if (owner && key.startsWith(own)) return share(keys.logical(key.slice(own.length)), key);
    const logical = keys.logical(key);
    // Bound structural changes arrive as one owner-qualified family from
    // the sync coordinator. A cache event can belong to another account.
    if (!logical || bound(logical)) return;
    const beforeEpoch = epoch;
    // A queued event can carry a value overwritten by a more recent gesture.
    const current = kv.get(key);
    if (canon(current) === canon(values.get(logical))) return;
    const idle = watchers.has(logical) && gesture.beforeApply();
    if (!idle) {
      adopt(logical, migrate(logical, current));
      return;
    }
    if (waiting.has(logical)) return;
    waiting.add(logical);
    const before = values.get(logical);
    void idle.then(() => {
      if (beforeEpoch !== epoch) return;
      waiting.delete(logical);
      if (disposed) return;
      // The other tab can replace this value more than once during the drag.
      const incoming = migrate(logical, kv.get(key));
      const released = values.get(logical);
      if (released === before) return adopt(logical, incoming);
      const remote = parseLayout(incoming);
      const local = parseLayout(released);
      if (remote && local) changed(logical, localPresentation(remote, local));
      if (commit(logical)) write(logical);
    });
  });
  for (const key of kv.keys(LAYOUT_PREFIX)) {
    const logical = keys.logical(key);
    if (logical) values.set(logical, migrate(logical, kv.get(key)));
  }

  return {
    gesture,
    bindOwner(account) {
      epoch++;
      waiting.clear();
      refused.clear();
      owner = account;
      if (!account) return;
      for (const key of kv.keys(`wm:cache:${owner}:`)) {
        const logical = keys.logical(key.slice(`wm:cache:${owner}:`.length));
        if (!logical || !bound(logical)) continue;
        // The account's cache supplies structure and weights; tab selection and zoom stay with this page.
        const cached = parseLayout(kv.get(key));
        const shown = parseLayout(values.get(logical));
        const restored = cached && shown ? localPresentation(cached, shown, true) : kv.get(key);
        changed(logical, restored);
        // Same-account pages and later applies then share this page's selection.
        if (canon(restored) !== canon(kv.get(key))) kv.set(key, restored);
      }
    },
    get: (key) => values.get(key),
    save,
    watchChanges(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    apply(key, value, pending = false) {
      // A same-account page of this device may already show this structure.
      const cached = bound(key) ? kv.get(cache(key)) : undefined;
      if (value !== undefined && sameStructure(cached, value)) value = cached;
      if (canon(value) === canon(values.get(key))) return;
      if (bound(key) && !pending) {
        if (value === undefined) kv.remove(cache(key));
        else kv.set(cache(key), value);
      }
      if (value === undefined) kv.remove(keys.physical(key));
      else {
        markReady(key);
        kv.set(keys.physical(key), value);
      }
      changed(key, value);
    },
    space(family, index) {
      const key = layoutKey(family, index);
      return {
        index,
        gesture,
        stored: values.get(key),
        focus:
          typeof kv.get(`wm:focus:${keys.physical(key)}`) === 'string'
            ? String(kv.get(`wm:focus:${keys.physical(key)}`))
            : undefined,
        saveFocus: (id) => kv.set(`wm:focus:${keys.physical(key)}`, id),
        save: (layout, initial) => save(key, layout, initial),
        taken: () =>
          [...kv.keys(LAYOUT_PREFIX), ...kv.keys('wm:cache:')].flatMap((other) => {
            if (other === keys.physical(key) || other === cache(key)) return [];
            const name = other
              .replace(/^wm:cache:[^:]*:/, '')
              .replace(/^layout:(phone|wide):/, LAYOUT_PREFIX);
            const layout = name === key && parseLayout(kv.get(other));
            return layout ? views(layout) : [];
          }),
        watch(fn) {
          watchers.set(key, fn);
          return () => void (watchers.get(key) === fn && watchers.delete(key));
        },
      };
    },
    reset(keep) {
      for (const key of [...values.keys()])
        if (!keep?.has(key)) {
          changed(key, undefined);
          if (!commit(key)) continue;
          if (bound(key)) kv.remove(cache(key));
          kv.remove(keys.physical(key));
          kv.remove(migrated(key));
          kv.remove(`wm:focus:${keys.physical(key)}`);
        }
    },
    dispose() {
      disposed = true;
      off();
    },
  };
}
