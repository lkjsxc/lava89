// With viewport measurement, near, uncovered slots acquire their card DOM and settled slots
// keep their identity across unrelated row patches.
import { append, type Child, h } from '../shared/h.ts';

type Slot = {
  readonly signature: string;
  draw?: () => Child;
};
const slots = new WeakMap<HTMLElement, Slot>();
const selector = '[data-ref-slot]';
const BATCH = 4;

export function canMeasureReferenceViewport(): boolean {
  // The observer can exist in a DOM that has no layout. The document viewport can be measured
  // before a row is attached, even while its own tab is hidden.
  return typeof IntersectionObserver !== 'undefined' && document.documentElement.clientHeight > 0;
}

export function quoteSlot(
  key: string,
  kind: 'quote' | 'ref',
  signature: string,
  draw: () => Child,
  loading: () => Child,
  lazy: boolean,
): HTMLElement {
  const el = h(
    'div',
    {
      class: kind === 'ref' ? 'quote-slot refcards' : 'quote-slot',
      'data-ref-slot': lazy ? key : undefined,
    },
    lazy ? loading() : draw(),
  );
  if (lazy) slots.set(el, { signature, draw });
  return el;
}

const nodes = (root: HTMLElement): HTMLElement[] => [
  ...root.querySelectorAll<HTMLElement>(selector),
];

/** Keep the actual card DOM (including media leases) when another reference changes. */
export function reuseReferenceSlots(before: HTMLElement, after: HTMLElement): void {
  const old = new Map(nodes(before).map((el) => [el.dataset.refSlot, el]));
  for (const next of nodes(after)) {
    const previous = old.get(next.dataset.refSlot);
    if (!previous) continue;
    old.delete(next.dataset.refSlot);
    const a = slots.get(previous);
    const b = slots.get(next);
    if (!a || !b) continue;
    if (a.signature === b.signature) {
      next.replaceWith(previous);
    } else {
      // A late result changes one slot, not its neighbors. Hold its previous height until the new card draws.
      const height = previous.getBoundingClientRect().height;
      if (height > 0) next.style.minHeight = `${height}px`;
    }
  }
}

/** Preserve an intra-note reading anchor, rather than just the outer row's top. */
export function holdReferenceAnchor(root: HTMLElement, viewport: HTMLElement): () => void {
  const top = viewport.getBoundingClientRect().top;
  const anchor = nodes(root).find((el) => {
    const rect = el.getBoundingClientRect();
    return (
      rect.height > 0 &&
      rect.bottom > top &&
      rect.top < top + viewport.clientHeight &&
      !behindFold(el, rect)
    );
  });
  if (!anchor) return () => {};
  const off = anchor.getBoundingClientRect().top;
  const key = anchor.dataset.refSlot;
  const row = anchor.closest<HTMLElement>('[data-key]')?.dataset.key;
  return () => {
    const current = anchor.isConnected
      ? anchor
      : nodes(root).find(
          (el) =>
            el.dataset.refSlot === key &&
            el.closest<HTMLElement>('[data-key]')?.dataset.key === row,
        );
    if (!current) return;
    const delta = current.getBoundingClientRect().top - off;
    if (Math.abs(delta) >= 1) viewport.scrollTop += delta;
  };
}

function behindFold(el: HTMLElement, rect: DOMRect): boolean {
  const fold = el.closest('.content.folded');
  return Boolean(fold && rect.top >= fold.getBoundingClientRect().bottom);
}

/** One frame at a time, in reading order. IDs are bounded independently of total card count. */
export function syncReferenceSlots(
  root: HTMLElement,
  viewport: HTMLElement,
): {
  ids: string[];
  more: boolean;
} {
  const bounds = viewport.getBoundingClientRect();
  const ids = new Set<string>();
  const work: HTMLElement[] = [];
  let more = false;
  if (!bounds.height || document.hidden) return { ids: [], more };
  for (const el of nodes(root)) {
    if (el.closest('[data-preview-scope]') !== root) continue;
    const rect = el.getBoundingClientRect();
    if (
      !rect.height ||
      behindFold(el, rect) ||
      rect.bottom < bounds.top - bounds.height ||
      rect.top > bounds.bottom + bounds.height
    )
      continue;
    if (ids.size < 32 && el.dataset.refSlot) ids.add(el.dataset.refSlot);
    if (!slots.get(el)?.draw) continue;
    if (work.length < BATCH) work.push(el);
    else more = true;
  }
  if (work.length) {
    const restore = holdReferenceAnchor(root, viewport);
    for (const el of work) {
      const slot = slots.get(el);
      const draw = slot?.draw;
      if (!slot || !draw) continue;
      slot.draw = undefined;
      el.replaceChildren();
      append(el, [draw()]);
      el.style.removeProperty('min-height');
    }
    restore();
    // Let folding and preview wants remeasure once, not once per card.
    for (const row of new Set(work.map((el) => el.closest('.note') ?? el)))
      row.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
  }
  return { ids: [...ids], more };
}
