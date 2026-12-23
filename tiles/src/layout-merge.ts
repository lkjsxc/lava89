// Three-way merge of layouts edited apart. `mine` keeps its shape and wins where both sides changed the same
// thing; what only `theirs` changed since `base` (tabs added, moved, closed or reordered, weights) is carried over.
import {
  addView,
  type LayoutNode,
  moveView,
  normalize,
  type PaneNode,
  paneOfView,
  panes,
  removeView,
  type SplitNode,
  views,
  type Zone,
} from './layout.js';
import { sharedLayout } from './layout-presentation.js';

const canon = (value: unknown): string | undefined =>
  JSON.stringify(value, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);
const byId = (root: LayoutNode, id: string): PaneNode | undefined =>
  panes(root).find((p) => p.id === id);

function splits(root: LayoutNode, found = new Map<string, SplitNode>()): Map<string, SplitNode> {
  if (root.type === 'split') {
    found.set(root.id, root);
    for (const child of root.children) splits(child, found);
  }
  return found;
}

function mapNodes(node: LayoutNode, fn: (n: LayoutNode) => LayoutNode): LayoutNode {
  return fn(
    node.type === 'pane' ? node : { ...node, children: node.children.map((c) => mapNodes(c, fn)) },
  );
}

/** Where a tile that `into` lacks stood in `theirs`: beside the nearest tile both have. */
function beside(theirs: LayoutNode, id: string, into: LayoutNode): [string, Zone] | undefined {
  if (theirs.type === 'pane') return;
  const at = theirs.children.findIndex((c) => panes(c).some((p) => p.id === id));
  const inner = theirs.children[at];
  if (!inner) return;
  const nearer = beside(inner, id, into);
  if (nearer) return nearer;
  const order = theirs.children
    .map((child, i) => ({ child, i }))
    .filter(({ i }) => i !== at)
    .sort((a, b) => Math.abs(a.i - at) - Math.abs(b.i - at));
  for (const { child, i } of order) {
    const shared = panes(child).filter((p) => byId(into, p.id));
    const anchor = i < at ? shared.at(-1) : shared[0];
    if (!anchor) continue;
    const after = i < at;
    return [
      anchor.id,
      theirs.dir === 'row' ? (after ? 'right' : 'left') : after ? 'bottom' : 'top',
    ];
  }
  return;
}

function place(root: LayoutNode, theirs: LayoutNode, tab: string): LayoutNode {
  const goal = paneOfView(theirs, tab);
  if (!goal) return root;
  const here = byId(root, goal.id);
  if (here) {
    const before = goal.tabs.slice(0, goal.tabs.indexOf(tab)).reverse();
    const prior = before.find((t) => here.tabs.includes(t));
    return moveView(root, tab, goal.id, 'center', prior ? here.tabs.indexOf(prior) + 1 : 0);
  }
  const found = beside(theirs, goal.id, root);
  const held = paneOfView(root, tab);
  // No tile in common (the other side was reset): a tab stays where it is, and a new one joins the first tile.
  if (!found) return held ? root : addView(root, panes(root)[0]?.id ?? '', tab, 'center');
  const [anchor, zone] = found;
  const next = held ? moveView(root, tab, anchor, zone) : addView(root, anchor, tab, zone);
  // Keep the tile's own identity, so its other tabs and later merges find it.
  const made = paneOfView(next, tab);
  if (!made || byId(root, made.id)) return next;
  return mapNodes(next, (n) => (n.id === made.id ? { ...n, id: goal.id } : n));
}

/** Length of the longest rising run (gaps allowed). */
function rising(list: readonly number[]): number {
  const best: number[] = [];
  for (const v of list) best.push(1 + Math.max(0, ...best.filter((_, j) => (list[j] ?? 0) < v)));
  return Math.max(0, ...best);
}

/** Whether `next` put a tab elsewhere: in another tile, or past neighbours that kept their order without it. */
function shifted(from: LayoutNode, next: LayoutNode, tab: string): boolean {
  const a = paneOfView(from, tab);
  const b = paneOfView(next, tab);
  if (!a || !b || a.id !== b.id) return true;
  const order = b.tabs.map((t) => a.tabs.indexOf(t)).filter((at) => at >= 0);
  const own = a.tabs.indexOf(tab);
  return rising(order.filter((at) => at !== own)) === rising(order);
}

/** The tree without its weights. */
const shape = (root: LayoutNode | null): LayoutNode | null =>
  root && mapNodes(root, (n) => (n.type === 'split' ? { ...n, sizes: [] } : n));

function joinTabs(o: LayoutNode | null, w: LayoutNode, x: LayoutNode): LayoutNode {
  const home = (root: LayoutNode | null, tab: string) => root && paneOfView(root, tab)?.id;
  let out = w;
  for (const tab of views(x)) {
    const was = home(o, tab);
    const added = !was && !home(w, tab);
    const moved = o && was && home(x, tab) !== was && !shifted(o, w, tab);
    if (added || moved) out = place(out, x, tab);
  }
  for (const tab of o ? views(o) : [])
    if (!home(x, tab) && home(w, tab) === home(o, tab)) out = removeView(out, tab) ?? out;
  return mapNodes(out, (n) => {
    if (n.type === 'split') return n;
    const [b, m, t] = [o && byId(o, n.id), byId(w, n.id), byId(x, n.id)];
    if (!b || !m || !t) return n;
    const common = (p: PaneNode) =>
      p.tabs.filter((v) => [n, b, m, t].every((q) => q.tabs.includes(v)));
    const order = same(common(m), common(b)) ? common(t) : common(m);
    const held = new Set(order);
    const { vtabs: _, ...rest } = n;
    const vtabs = Boolean(m.vtabs) === Boolean(b.vtabs) ? t.vtabs : m.vtabs;
    return {
      ...rest,
      tabs: n.tabs.map((v) => (held.has(v) ? (order.shift() ?? v) : v)),
      ...(vtabs ? { vtabs } : {}),
    };
  });
}

export function mergeLayouts(
  base: LayoutNode | null,
  mine: LayoutNode | null,
  theirs: LayoutNode | null,
): LayoutNode | null {
  const [o, w, x] = [base, mine, theirs].map((n) => n && sharedLayout(n)) as (LayoutNode | null)[];
  if (same(w, x) || same(x, o)) return w ?? null;
  if (same(w, o)) return x ?? null;
  if (!w || !x) return w ?? x ?? null;
  // One side's shape is taken whole where the other changed weights at most.
  const old = shape(o ?? null);
  const out = same(shape(w), old) ? x : same(shape(x), old) ? w : joinTabs(o ?? null, w, x);
  const [before, own, other] = [o, w, x].map((n) => (n ? splits(n) : new Map<string, SplitNode>()));
  const ids = (s: SplitNode) => s.children.map((c) => c.id);
  const sized = mapNodes(out, (n) => {
    if (n.type === 'pane') return n;
    const fits = (s?: SplitNode) => s && same(ids(s), ids(n));
    const [b, m, t] = [before?.get(n.id), own?.get(n.id), other?.get(n.id)];
    if (m && fits(m) && !(b && same(b.sizes, m.sizes))) return { ...n, sizes: m.sizes };
    return t && fits(t) ? { ...n, sizes: t.sizes } : n;
  });
  return sharedLayout(normalize(sized) ?? w);
}
