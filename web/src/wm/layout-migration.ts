import { type LayoutNode, panes, retainViews, views } from 'lava89-tiles';
import { layoutKey } from '../shared/layout-store.ts';
import { loadViewState } from '../shared/view-state.ts';
import { kindOf } from '../views/registry.ts';
import { createClosed } from './closed.ts';
import { NEW_TAB } from './launcher.ts';
import { FAMILY, RESTORED_RELAYS } from './presets.ts';

export const SECOND_WORKSPACE = layoutKey(FAMILY, 2);

function legacyReadingDefault(layout: LayoutNode): boolean {
  if (layout.type !== 'pane' || !/^[a-f0-9]{8}$/.test(layout.id) || layout.zoom || layout.vtabs)
    return false;
  if (
    layout.active !== 'global' ||
    layout.tabs.length !== 2 ||
    layout.tabs[0] !== 'global' ||
    layout.tabs[1] !== 'bookmarks'
  )
    return false;
  // Older presets used bare hex pane IDs. A layout or saved tab state showing a reader edit stays.
  // The feed's automatically remembered head alone is not a customization.
  return (
    createClosed('main2').size() === 0 &&
    layout.tabs.every((tab) =>
      Object.keys(loadViewState(`main2:${tab}`)).every((key) => key === 'head'),
    )
  );
}

function migrateRelays(layout: LayoutNode): LayoutNode {
  const used = new Set(views(layout));
  const replacements = new Map<string, string>();
  for (const tab of used) {
    if (kindOf(tab) !== 'relays') continue;
    const base = RESTORED_RELAYS + tab.slice('relays'.length);
    let next = base;
    for (let n = 2; used.has(next); n++) next = `${base}~${n}`;
    replacements.set(tab, next);
    used.add(next);
  }
  if (!replacements.size) return layout;
  const replace = (tab: string): string => replacements.get(tab) ?? tab;
  const visit = (node: LayoutNode): LayoutNode =>
    node.type === 'pane'
      ? { ...node, tabs: node.tabs.map(replace), active: replace(node.active) }
      : { ...node, children: node.children.map(visit) };
  return visit(layout);
}

/** Inspect the validated source as well, since the parser can already have discarded an obsolete ID. */
export function migrateLayout(
  layout: LayoutNode,
  source: unknown,
  checkReadingDefault: boolean,
): LayoutNode {
  const saved = source as LayoutNode; // parseLayout validated the shape
  if (checkReadingDefault && legacyReadingDefault(saved))
    return { type: 'pane', id: saved.id, tabs: [NEW_TAB], active: NEW_TAB };
  const keep = (tab: string): boolean => kindOf(tab) !== 'join';
  if (
    panes(saved).every(
      (pane) => (typeof pane.active !== 'string' || keep(pane.active)) && pane.tabs.every(keep),
    )
  )
    return migrateRelays(layout);
  const kept = retainViews(layout, { has: keep });
  return kept
    ? migrateRelays(kept)
    : { type: 'pane', id: layout.id, tabs: [NEW_TAB], active: NEW_TAB };
}
