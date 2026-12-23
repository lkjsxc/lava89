// Joins two copies of the nine-workspace record that were edited apart, workspace by workspace.
import { type LayoutNode, mergeLayouts, panes, views } from 'lava89-tiles';
import { localPresentation, sharedLayout } from 'lava89-tiles/presentation';
import type { Source } from '../engine/record-sync-entry.ts';
import type { NappletTarget } from '../napplets/napplet-tab-target.ts';
import { kindOf } from '../views/registry.ts';
import { NEW_TAB } from './launcher.ts';

type Slot = Record<string, NappletTarget> | null;
type Trees = {
  version: number;
  layouts: (LayoutNode | null)[];
  napplets?: Slot[];
};
type Parse = (value: unknown) => { record: Trees } | undefined;

const related = (a: LayoutNode | null, b: LayoutNode | null): boolean => {
  const ids = new Set(a ? panes(a).map((p) => p.id) : []);
  return Boolean(b && panes(b).some((p) => ids.has(p.id)));
};
/** A workspace only looked at: its default New tab is not an edit. */
const untouched = (root: LayoutNode): boolean =>
  views(root).every((tab) => kindOf(tab) === NEW_TAB);

/** Each device keeps its own sizes. A new device's default shares no tile with the account's layout: that layout
 * stays, with the tabs opened here added. */
const joinTree = (
  base: LayoutNode | null,
  mine: LayoutNode | null,
  theirs: LayoutNode | null,
  from: Source,
): LayoutNode | null => {
  if (from === 'page') return mergeLayouts(base, mine, theirs);
  if (!base && mine && theirs && untouched(mine)) return theirs;
  const yields = from === 'newer' || (from === 'first' && !related(base, theirs));
  const joined = yields ? mergeLayouts(base, theirs, mine) : mergeLayouts(base, mine, theirs);
  return joined && sharedLayout(localPresentation(joined, mine));
};

export const mergeRecords =
  (parse: Parse, finish: (record: Trees) => unknown) =>
  (base: unknown, mine: unknown, theirs: unknown, from: Source): unknown | undefined => {
    const own = parse(mine)?.record;
    const other = parse(theirs)?.record;
    if (!own || !other) return;
    const before = parse(base)?.record;
    const layouts = own.layouts.map((tree, i) =>
      joinTree(before?.layouts[i] ?? null, tree, other.layouts[i] ?? null, from),
    );
    const napplets = layouts.map((tree, i): Slot => {
      const entries = (tree ? views(tree) : []).flatMap((tab) => {
        const [b, m, t] = [before, own, other].map((r) => r?.napplets?.[i]?.[tab]);
        const target = m && JSON.stringify(m) !== JSON.stringify(b) ? m : (t ?? m);
        return target ? [[tab, target] as const] : [];
      });
      return entries.length ? Object.fromEntries(entries) : null;
    });
    return finish({ version: 1, layouts, ...(napplets.some(Boolean) ? { napplets } : {}) });
  };
