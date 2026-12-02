// One record for the nine layout trees of this viewport family. Drafts, private views and reading positions stay local.
import type { createRecordSync } from '../engine/record-sync.ts';
import { layoutKey } from '../shared/layout-store.ts';
import { kv } from '../shared/storage.ts';
import { parseLayout } from './layout-parse.ts';
import type { LayoutScope } from './layout-scope.ts';
import { FAMILY } from './presets.ts';
import { SPACES } from './spaces.ts';
import type { WmStore } from './store.ts';

export function registerWmSync(
  coordinator: ReturnType<typeof createRecordSync>,
  store: WmStore,
  scope: LayoutScope,
) {
  const keys = Array.from({ length: SPACES }, (_, i) => layoutKey(FAMILY, i + 1));
  const notify = coordinator.register(`lava89:wm:${scope}`, {
    activate(account, hasSaved) {
      const ownerKey = `sync-layout-owner:${scope}`;
      const previous = kv.get(ownerKey);
      if (!hasSaved && typeof previous === 'string' && previous !== account)
        keys.forEach((key) => store.apply(key, undefined));
      kv.set(ownerKey, account);
    },
    snapshot: () => ({ version: 1, layouts: keys.map((key) => store.get(key) ?? null) }),
    apply(value) {
      const record = value as { version?: unknown; layouts?: unknown } | null;
      if (
        record?.version !== 1 ||
        !Array.isArray(record.layouts) ||
        record.layouts.length !== SPACES
      )
        return false;
      const layouts = record.layouts.map((layout: unknown) =>
        layout === null ? undefined : parseLayout(layout),
      );
      if (layouts.some((layout) => layout === null)) return false;
      keys.forEach((key, i) => store.apply(key, layouts[i]));
      return true;
    },
  });
  return store.watchLocal((key) => {
    if (keys.includes(key)) notify();
  });
}
