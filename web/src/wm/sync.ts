// One record for the nine layout trees of this viewport family. Drafts, private views and reading positions stay local.

import { inspectLayout, type LayoutNode, views } from 'lava89-tiles';
import { localPresentation, sharedLayout } from 'lava89-tiles/presentation';
import type { createRecordSync } from '../engine/record-sync.ts';
import { committedEdit } from '../engine/record-sync-meta.ts';
import {
  applyNappletTabTarget,
  type NappletTab,
  type NappletTarget,
  nappletTabTarget,
  refreshNappletTarget,
  savedNappletTabTarget,
} from '../napplets/napplet-tab-target.ts';
import { layoutKey } from '../shared/layout-store.ts';
import { bindNappletFamily, type Family, type Identity } from '../shared/napplet-identity.ts';
import { kv } from '../shared/storage.ts';
import { loadViewState } from '../shared/view-state.ts';
import { kindOf } from '../views/registry.ts';
import { migrateLayout } from './layout-migration.ts';
import type { LayoutScope } from './layout-scope.ts';
import { FAMILY } from './presets.ts';
import { mergeRecords } from './record-merge.ts';
import { SPACES } from './spaces.ts';
import type { WmStore } from './store.ts';

const instance = (tab: string, index: number): string => `${FAMILY}${index + 1}:${tab}`;

// Before targets were bound to an account and viewport (6d066c452), a tab's identity lived only in
// its view storage. The first binding on this device after that change adopts what it finds there;
// a later account starts from its own record. View storage itself is left as it is.
const legacyTargets = (): Map<string, NappletTarget> =>
  new Map(
    kv.keys(`view:${FAMILY}`).flatMap((key) => {
      const name = key.slice('view:'.length);
      const tab = name.slice(name.indexOf(':') + 1);
      if (kindOf(tab) !== 'napplet' || tab.includes(':')) return [];
      const target = savedNappletTabTarget((kv.get(key) ?? {}) as NappletTab);
      return target ? [[name, target] as const] : [];
    }),
  );

function nappletTargets(
  layouts: readonly (LayoutNode | null)[],
  lookup: (tab: string, index: number) => NappletTarget | undefined,
): (Record<string, NappletTarget> | null)[] | undefined {
  const targets = layouts.map((layout, i) => {
    if (!layout) return null;
    const entries = views(layout).flatMap((tab) => {
      // A colon separates local state keys from companion keys such as :say and :outbox.
      if (kindOf(tab) !== 'napplet' || tab.includes(':')) return [];
      const target = lookup(tab, i);
      return target ? ([[tab, target]] as const) : [];
    });
    return entries.length ? Object.fromEntries(entries) : null;
  });
  if (targets.some(Boolean)) return targets;
}

function parseRecord(value: unknown) {
  const record = value as {
    version?: unknown;
    layouts?: unknown;
    napplets?: unknown;
    presentation?: unknown;
  } | null;
  if (record?.version !== 1 || !Array.isArray(record.layouts) || record.layouts.length !== SPACES)
    return;
  let repaired = false;
  const layouts = record.layouts.map((raw: unknown, i) => {
    if (raw === null) return undefined;
    const parsed = inspectLayout(raw);
    if (!parsed) return null;
    const next = migrateLayout(parsed.layout, raw, i === 1 && record.presentation !== 'local');
    // Only repeated instance IDs and the explicit layout migrations require a write back.
    repaired ||= parsed.duplicateIds || next !== parsed.layout;
    return next;
  });
  if (layouts.some((layout) => layout === null)) return;
  const trees = layouts.map((layout) => layout ?? null);
  const slots: unknown[] = Array.isArray(record.napplets) ? record.napplets : [];
  const napplets = nappletTargets(trees, (tab, i) => {
    const slot = slots[i];
    if (slot && typeof slot === 'object' && Object.hasOwn(slot, tab))
      return nappletTabTarget((slot as Record<string, unknown>)[tab]);
  });
  return {
    repaired,
    record: { version: 1, layouts: trees, ...(napplets ? { napplets } : {}) },
  };
}

function structuralRecord(record: NonNullable<ReturnType<typeof parseRecord>>['record']) {
  return {
    ...record,
    presentation: 'local',
    layouts: record.layouts.map((tree) => (tree ? sharedLayout(tree) : null)),
  };
}

export function registerWmSync(
  coordinator: Pick<ReturnType<typeof createRecordSync>, 'register'>,
  store: WmStore,
  scope: LayoutScope,
) {
  const keys = Array.from({ length: SPACES }, (_, i) => layoutKey(FAMILY, i + 1));
  const tag = `lava89:wm:${scope}`;
  let owner = '';
  let targets: Family | undefined;
  let legacy: Map<string, NappletTarget> | undefined;
  // Targets kept from the previous account's tree: shown, never published as this account's own,
  // and replaced by its own record or by a new local launch in that tab.
  const borrowed = new Map<string, Identity | undefined>();
  const adopted = `napplet-targets-bound:${scope}`;
  const notify = coordinator.register(tag, {
    gesture: store.gesture,
    bindOwner(account) {
      owner = account;
      const previous = targets;
      const shown = keys.map((key) => store.get(key));
      targets = owner ? bindNappletFamily(owner, scope) : undefined;
      legacy = targets && !kv.get(adopted) ? legacyTargets() : undefined;
      borrowed.clear();
      if (targets) kv.set(adopted, true);
      store.bindOwner(account);
      // A mounted instance may survive an account switch with the same tree. An account with no cached
      // layout keeps the tree on screen, so it keeps that tree's targets until its own record applies.
      for (const [i, key] of keys.entries()) {
        const value = store.get(key);
        const kept = value === shown[i] ? previous : undefined;
        const tree = inspectLayout(value)?.layout;
        for (const tab of tree ? views(tree) : []) {
          if (kindOf(tab) !== 'napplet') continue;
          const name = instance(tab, i);
          const old = legacy?.get(name);
          const carried = old ? { ...old, layoutTarget: old } : kept?.get(name);
          if (carried && !targets?.get(name)) {
            targets?.set(name, carried);
            if (!old) borrowed.set(name, targets?.get(name));
          }
          refreshNappletTarget(name);
        }
      }
      previous?.close();
    },
    dispose: () => targets?.close(),
    orderByEdit: true,
    snapshot() {
      const layouts = keys.map((key) => {
        const tree = inspectLayout(store.get(key))?.layout;
        return tree ? sharedLayout(tree) : null;
      });
      const napplets = nappletTargets(
        layouts.map((layout) => inspectLayout(layout)?.layout ?? null),
        (tab, i) => {
          const name = instance(tab, i);
          const own = targets?.get(name);
          if (own && borrowed.get(name) === own) return;
          return savedNappletTabTarget(targets ? (own ?? {}) : loadViewState<NappletTab>(name));
        },
      );
      return { version: 1, presentation: 'local', layouts, ...(napplets ? { napplets } : {}) };
    },
    project(value) {
      const parsed = parseRecord(value);
      return parsed && !parsed.repaired ? structuralRecord(parsed.record) : value;
    },
    repair(value) {
      const parsed = parseRecord(value);
      if (parsed?.repaired) return structuralRecord(parsed.record);
    },
    merge: mergeRecords(parseRecord, structuralRecord),
    apply(value, localEdit) {
      const parsed = parseRecord(value);
      if (!parsed) return false;
      const { layouts, napplets } = parsed.record;
      const local =
        owner && !localEdit ? parseRecord(committedEdit(owner, tag))?.record.layouts : undefined;
      const open = new Set<string>();
      keys.forEach((key, i) => {
        const tree = layouts[i];
        for (const tab of tree ? views(tree) : []) {
          if (kindOf(tab) !== 'napplet' || tab.includes(':')) continue;
          const name = instance(tab, i);
          open.add(name);
          // A record without targets (an older client, or a device that knows none) keeps known ones.
          // This account's own edits leave borrowed targets out, which is not a removal.
          const target = napplets?.[i]?.[tab] ?? legacy?.get(name);
          const lent = borrowed.has(name);
          if (target || (lent ? !localEdit : napplets))
            applyNappletTabTarget(name, target, targets);
        }
        store.apply(
          key,
          tree
            ? localPresentation(
                tree,
                inspectLayout(store.get(key))?.layout ?? null,
                localEdit,
                local?.[i],
              )
            : undefined,
          localEdit,
        );
      });
      targets?.retain(open);
      if (!localEdit) borrowed.clear();
      return true;
    },
  });
  return store.watchChanges((key, source) => {
    if (keys.includes(key)) return notify(source === 'storage' ? source : source === 'initial');
  });
}
