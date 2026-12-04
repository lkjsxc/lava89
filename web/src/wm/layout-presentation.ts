// Relay trees carry structure only. Canonical placeholders keep the existing wire
// shape readable by older clients; their values are never adopted as presentation.
import { type LayoutNode, normalize, panes } from './layout.ts';

export function sharedLayout(node: LayoutNode): LayoutNode {
  if (node.type === 'pane') {
    const { zoom: _, ...structure } = node;
    return { ...structure, active: node.tabs[0] ?? '' };
  }
  return {
    ...node,
    children: node.children.map(sharedLayout),
    sizes: node.children.map(() => 1 / node.children.length),
  };
}

// Match surviving tiles and split children by stable identity. A new tile has
// no local selection, zoom or size; a deleted selection falls back to its first tab.
export function localPresentation(remote: LayoutNode, local: LayoutNode | null): LayoutNode {
  const tiles = local ? panes(local) : [];
  const splits = new Map<string, Extract<LayoutNode, { type: 'split' }>>();
  const index = (node: LayoutNode): void => {
    if (node.type === 'pane') return;
    splits.set(node.id, node);
    node.children.forEach(index);
  };
  if (local) index(local);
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
    const saved = splits.get(node.id);
    return {
      ...node,
      children: node.children.map(restore),
      sizes: node.children.map((child) => {
        const at = saved?.children.findIndex((c) => c.id === child.id) ?? -1;
        return saved?.sizes[at] ?? 1 / node.children.length;
      }),
    };
  };
  return normalize(restore(remote)) ?? sharedLayout(remote);
}
