// One record for the nine layout trees of this viewport family. Drafts, private views and reading positions stay local.
import type { createRecordSync } from '../engine/record-sync.ts';
import { layoutKey } from '../shared/layout-store.ts';
import { inspectLayout } from './layout-parse.ts';
import type { LayoutScope } from './layout-scope.ts';
import { FAMILY } from './presets.ts';
import { SPACES } from './spaces.ts';
import type { WmStore } from './store.ts';

// Only repeated instance ids are provably corrupt; never infer duplication from a view kind.
function parseRecord(value: unknown) {
  const record = value as { version?: unknown; layouts?: unknown } | null;
  if (record?.version !== 1 || !Array.isArray(record.layouts) || record.layouts.length !== SPACES)
    return;
  const layouts = record.layouts.map((layout: unknown) =>
    layout === null ? undefined : inspectLayout(layout),
  );
  if (layouts.some((layout) => layout === null)) return;
  return {
    duplicateIds: layouts.some((layout) => layout?.duplicateIds),
    layouts: layouts.map((layout) => layout?.layout ?? null),
  };
}

export function registerWmSync(
  coordinator: ReturnType<typeof createRecordSync>,
  store: WmStore,
  scope: LayoutScope,
) {
  const keys = Array.from({ length: SPACES }, (_, i) => layoutKey(FAMILY, i + 1));
  const notify = coordinator.register(`lava89:wm:${scope}`, {
    snapshot: () => ({ version: 1, layouts: keys.map((key) => store.get(key) ?? null) }),
    repair(value) {
      const parsed = parseRecord(value);
      if (parsed?.duplicateIds) return { version: 1, layouts: parsed.layouts };
    },
    apply(value) {
      const parsed = parseRecord(value);
      if (!parsed) return false;
      keys.forEach((key, i) => store.apply(key, parsed.layouts[i] ?? undefined));
      return true;
    },
  });
  return store.watchLocal((key) => {
    if (keys.includes(key)) notify();
  });
}
