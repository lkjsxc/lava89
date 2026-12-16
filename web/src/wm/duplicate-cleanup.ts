// Distinct view ids may be deliberate, even if their kinds and titles match.
// Only the reader may select those to close; archive them through the reset path.

import * as L from 'lava89-tiles';
import { kindOf, viewOf } from '../views/registry.ts';
import { type ResetParts, resetLayout } from './reset.ts';

export type DuplicateGroup = {
  readonly kind: string;
  readonly tabs: readonly { id: string; title: string }[];
};
export type DuplicateCleanup = {
  /** Candidates, not asserted duplicates: different targets can share a kind/title. */
  duplicateCandidates(): readonly DuplicateGroup[];
  /** Explicit tab ids in the current workspace; keep at least one of each kind.
   * False without changing layout if selection is stale or archival fails. */
  cleanupDuplicates(ids: readonly string[]): boolean;
};

export function createDuplicateCleanup(
  p: ResetParts,
  title: (id: string) => string,
): DuplicateCleanup {
  const duplicateCandidates = (): DuplicateGroup[] => {
    const groups = new Map<string, { id: string; title: string }[]>();
    for (const id of L.views(p.root())) {
      if (!viewOf(id)) continue;
      const kind = kindOf(id);
      const group = groups.get(kind) ?? [];
      group.push({ id, title: title(id) });
      groups.set(kind, group);
    }
    return [...groups].flatMap(([kind, tabs]) => (tabs.length > 1 ? [{ kind, tabs }] : []));
  };
  return {
    duplicateCandidates,
    cleanupDuplicates(ids) {
      if (!p.live() || !ids.length) return false;
      const selected = new Set(ids);
      const groups = duplicateCandidates();
      const candidates = new Set(groups.flatMap(({ tabs }) => tabs.map(({ id }) => id)));
      if (
        [...selected].some((id) => !candidates.has(id)) ||
        groups.some(({ tabs }) => tabs.every(({ id }) => selected.has(id)))
      )
        return false;
      let next: L.LayoutNode | null = p.root();
      for (const id of selected) next = next && L.removeView(next, id);
      return !!next && !!resetLayout(p, next, false);
    },
  };
}
