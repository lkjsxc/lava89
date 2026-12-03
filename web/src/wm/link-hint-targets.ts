const TARGETS = [
  'a[href], button, input:not([type="hidden"]), textarea, select, details > summary:first-of-type',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="link"], [role="button"], [role="tab"], [role="option"]',
  '[role="checkbox"], [role="radio"], [role="switch"]',
  '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
  '[data-link-hint]',
].join(', ');
const BLOCKED = '[inert], [aria-hidden="true"], [aria-disabled="true"], :disabled';
type Bounds = Readonly<Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>>;
export type HintTarget = { el: HTMLElement; box: Bounds; limit: Bounds };
// Pointer-grab controls keep an action for hint activation, keyed weakly by the live control.
export const hintClicks = new WeakMap<HTMLElement, () => void>();

const viewport = (): Bounds => {
  const { clientWidth, clientHeight } = document.documentElement;
  const port = window.visualViewport;
  return {
    left: port?.offsetLeft ?? 0,
    top: port?.offsetTop ?? 0,
    right: Math.min(clientWidth, (port?.offsetLeft ?? 0) + (port?.width ?? clientWidth)),
    bottom: Math.min(clientHeight, (port?.offsetTop ?? 0) + (port?.height ?? clientHeight)),
  };
};
const within = (box: Bounds, limit: Bounds, x = true, y = true): Bounds => ({
  left: x ? Math.max(box.left, limit.left) : box.left,
  top: y ? Math.max(box.top, limit.top) : box.top,
  right: x ? Math.min(box.right, limit.right) : box.right,
  bottom: y ? Math.min(box.bottom, limit.bottom) : box.bottom,
});
const hasArea = (b: Bounds): boolean => b.right > b.left && b.bottom > b.top;
const reading = (a: Bounds, b: Bounds): number => a.top - b.top || a.left - b.left;

export function hintDisabled(el: HTMLElement): boolean {
  return !el.isConnected || el.closest(BLOCKED) !== null;
}

export function hintField(el: HTMLElement): boolean {
  return (
    el.isContentEditable ||
    el.matches(
      'textarea, select, input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="hidden"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])',
    )
  );
}

function inRoot(root: HTMLElement, limit: Bounds): HintTarget[] {
  const clips = new Map<HTMLElement, Bounds | null>();
  const clip = (el: HTMLElement | null): Bounds | null => {
    if (!el || el === root.parentElement) return limit;
    if (clips.has(el)) return clips.get(el) ?? null;
    const outer = clip(el.parentElement);
    const style = getComputedStyle(el);
    const x = style.overflowX !== 'visible';
    const y = style.overflowY !== 'visible';
    const box =
      !outer || style.opacity === '0'
        ? null
        : x || y
          ? within(outer, el.getBoundingClientRect(), x, y)
          : outer;
    clips.set(el, box);
    return box;
  };
  const ordered: HintTarget[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(TARGETS)) {
    let outer: Bounds | null | undefined;
    for (const rect of el.getClientRects()) {
      // The mounted feed can extend well past this tile. Skip its offscreen controls before reading styles.
      if (!hasArea(within(rect, limit))) continue;
      if (outer === undefined) {
        if (hintDisabled(el) || getComputedStyle(el).opacity === '0') break;
        // An editing host gets one label even when the same attribute is also set on a child.
        if (
          el.hasAttribute('contenteditable') &&
          el.isContentEditable &&
          el.parentElement?.isContentEditable
        )
          break;
        outer = clip(el.parentElement);
      }
      if (!outer || !hasArea(outer)) break;
      const box = within(rect, outer);
      if (!hasArea(box)) continue;
      // Test just inside the corner where the pill sits, including rounded controls and partly clipped lines.
      const x = box.left + Math.min(7, (box.right - box.left) / 2);
      const y = box.top + Math.min(7, (box.bottom - box.top) / 2);
      if (!el.contains(document.elementFromPoint(x, y))) continue;
      ordered.push({ el, box, limit });
      break;
    }
  }
  return ordered.sort((a, b) => reading(a.box, b.box));
}

export function hintTargets(roots: readonly HTMLElement[]): HintTarget[] {
  const view = viewport();
  return roots
    .map((root) => ({ root, limit: within(root.getBoundingClientRect(), view) }))
    .filter(({ limit }) => hasArea(limit))
    .sort((a, b) => reading(a.limit, b.limit))
    .flatMap(({ root, limit }) => inRoot(root, limit));
}
