// Validates persisted (untrusted) layout JSON into a normalized tree; null when malformed.
import { type LayoutNode, retainViews, views } from './layout.ts';

function readLayout(value: unknown): LayoutNode | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string') return null;
  const strings = (x: unknown): x is string[] =>
    Array.isArray(x) && x.every((t) => typeof t === 'string');
  if (v.type === 'pane' && strings(v.tabs))
    return {
      type: 'pane',
      id: v.id,
      tabs: v.tabs,
      active: typeof v.active === 'string' ? v.active : '',
      ...(v.zoom === 'max' || v.zoom === 'min' ? { zoom: v.zoom } : {}),
      ...(v.vtabs === true ? { vtabs: true as const } : {}),
    };
  if (v.type !== 'split' || (v.dir !== 'row' && v.dir !== 'col') || !Array.isArray(v.children))
    return null;
  const children = v.children.map(readLayout);
  if (children.some((c) => !c)) return null;
  const sizes = Array.isArray(v.sizes) ? v.sizes.map(Number) : [];
  return {
    type: 'split',
    id: v.id,
    dir: v.dir,
    children: children as LayoutNode[],
    sizes,
  };
}

// The same tab id refers to the same local instance, even in different panes.
// Different ids of the same kind are independent instances and must survive.
export function inspectLayout(
  value: unknown,
): { layout: LayoutNode; duplicateIds: boolean } | null {
  const raw = readLayout(value);
  if (!raw) return null;
  const ids = views(raw);
  const layout = retainViews(raw, { has: () => true });
  return layout && { layout, duplicateIds: new Set(ids).size !== ids.length };
}

export function parseLayout(value: unknown): LayoutNode | null {
  return inspectLayout(value)?.layout ?? null;
}
