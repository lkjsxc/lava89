// Everything the WM keeps in storage (`layout:*`: the layouts, and each family's workspace), mirrored in memory.
// A controller therefore starts on its saved layout at once, and switching workspaces never draws a default first.
import { LAYOUT_PREFIX, layoutKey } from '../shared/layout-store.ts';
import { kv } from '../shared/storage.ts';
import { createLayoutGesture, type LayoutGesture } from './layout-gesture.ts';
import { migrateLayout, SECOND_WORKSPACE } from './layout-migration.ts';
import { parseLayout } from './layout-parse.ts';
import { localPresentation } from './layout-presentation.ts';
import { type LayoutScope, scopedLayoutKeys } from './layout-scope.ts';
import type { Space } from './spaces.ts';

const SAVE_MS = 400; // a layout changes continuously during a drag

export type WmStore = {
  readonly gesture: LayoutGesture;
  get(key: string): unknown;
  /** Kept at once, written a moment later. */
  save(key: string, value: unknown): void;
  watchLocal(fn: (key: string, initial?: boolean) => void): () => void;
  apply(key: string, value: unknown): void;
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

export function createWmStore(scope?: LayoutScope): WmStore {
  const gesture = createLayoutGesture();
  const keys = scopedLayoutKeys(scope);
  // Bounds of the four maps: one entry per `layout:*` key (families × (workspaces + 1)).
  const values = new Map<string, unknown>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const written = new Map<string, string>(); // our last write per key, to tell its echo from a foreign change
  const watchers = new Map<string, (value: unknown) => void>();
  const local = new Set<(key: string, initial?: boolean) => void>();
  const waiting = new Set<string>(); // Only layouts with an active watcher.
  let disposed = false;

  const migrated = (key: string) => `wm:layoutReady:${keys.physical(key)}`;
  const markReady = (key: string): void => {
    if (key === SECOND_WORKSPACE) kv.set(migrated(key), true);
  };
  const write = (key: string): void => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    written.set(key, JSON.stringify(values.get(key)));
    markReady(key);
    kv.set(keys.physical(key), values.get(key));
  };
  const flush = (): void => [...timers.keys()].forEach(write);
  const save = (key: string, value: unknown, initial = false): void => {
    // Nothing new (a page that just loaded saves what it read): writing it would undo another browser tab's change
    // made meanwhile, since a foreign write wins.
    if (canon(value) === canon(values.get(key))) return;
    values.set(key, value);
    for (const fn of local) fn(key, initial);
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => write(key), SAVE_MS),
    );
  };
  /** A change made by another browser tab (or a reset from Settings, through `changed`). */
  const changed = (key: string, value: unknown): void => {
    if (!key.startsWith(LAYOUT_PREFIX)) return;
    clearTimeout(timers.get(key)); // a foreign change wins over ours still pending
    timers.delete(key);
    written.delete(key);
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
  const off = kv.onChanged((key, value) => {
    const logical = keys.logical(key);
    if (!logical) return;
    const idle = watchers.has(logical) && gesture.beforeApply();
    if (!idle) {
      changed(logical, migrate(logical, value));
      return;
    }
    if (waiting.has(logical)) return;
    waiting.add(logical);
    const before = values.get(logical);
    void idle.then(() => {
      waiting.delete(logical);
      if (disposed) return;
      // The other tab can replace this value more than once during the drag.
      const incoming = migrate(logical, kv.get(key));
      const current = values.get(logical);
      const remote = parseLayout(incoming);
      const released = current !== before && timers.has(logical) ? parseLayout(current) : null;
      if (!remote || !released) return changed(logical, incoming);
      const merged = localPresentation(remote, released);
      changed(logical, merged);
      if (canon(merged) !== canon(incoming)) write(logical);
      for (const fn of local) fn(logical);
    });
  });
  window.addEventListener('pagehide', flush);
  for (const key of kv.keys(LAYOUT_PREFIX)) {
    const logical = keys.logical(key);
    if (logical) values.set(logical, migrate(logical, kv.get(key)));
  }

  return {
    gesture,
    get: (key) => values.get(key),
    save,
    watchLocal(fn) {
      local.add(fn);
      return () => void local.delete(fn);
    },
    apply(key, value) {
      if (canon(value) === canon(values.get(key))) return;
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
        watch(fn) {
          watchers.set(key, fn);
          return () => void (watchers.get(key) === fn && watchers.delete(key));
        },
      };
    },
    reset(keep) {
      for (const key of [...values.keys()])
        if (!keep?.has(key)) {
          kv.remove(keys.physical(key));
          kv.remove(migrated(key));
          kv.remove(`wm:focus:${keys.physical(key)}`);
          changed(key, undefined);
          for (const fn of local) fn(key);
        }
    },
    dispose() {
      disposed = true;
      flush();
      off();
      window.removeEventListener('pagehide', flush);
    },
  };
}
