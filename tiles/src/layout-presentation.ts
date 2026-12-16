// Relay trees carry structure and starter ratios. A split already sized on
// this device keeps its matching children at their local weights.
import { type LayoutNode, normalize, panes } from './layout.js';

export function sharedLayout(node: LayoutNode): LayoutNode {
  if (node.type === 'pane') {
    const { zoom: _, ...structure } = node;
    return { ...structure, active: node.tabs[0] ?? '' };
  }
  return {
    ...node,
    children: node.children.map(sharedLayout),
  };
}

// Match surviving tiles and split children by stable identity. A new tile has
// no local selection or zoom; a deleted selection falls back to its first tab.
export function localPresentation(
  remote: LayoutNode,
  local: LayoutNode | null,
  savedEdit = false,
  committed: LayoutNode | null = null,
): LayoutNode {
  const tiles = local ? panes(local) : [];
  const splits = new Map<string, Extract<LayoutNode, { type: 'split' }>>();
  const index = (node: LayoutNode): void => {
    if (node.type === 'pane') return;
    splits.set(node.id, node);
    node.children.forEach(index);
  };
  if (local) index(local);
  // A successful edit, including an acknowledged one, outranks the
  // best-effort workspace cache. Restore only matching split/child IDs.
  if (committed) index(committed);
  const restore = (node: LayoutNode): LayoutNode => {
    if (node.type === 'pane') {
      const saved =
        tiles.find((p) => p.id === node.id) ??
        tiles.find(
          (p) => p.tabs.length === node.tabs.length && p.tabs.every((t) => node.tabs.includes(t)),
        );
      const { zoom: _, ...structure } = node;
      return {
        ...structure,
        active: saved && node.tabs.includes(saved.active) ? saved.active : (node.tabs[0] ?? ''),
        ...(saved?.zoom ? { zoom: saved.zoom } : {}),
      };
    }
    const saved = savedEdit ? undefined : splits.get(node.id);
    return {
      ...node,
      children: node.children.map(restore),
      sizes: node.children.map((child, index) => {
        const at = saved?.children.findIndex((c) => c.id === child.id) ?? -1;
        return saved?.sizes[at] ?? node.sizes[index] ?? 1 / node.children.length;
      }),
    };
  };
  return normalize(restore(remote)) ?? sharedLayout(remote);
}
