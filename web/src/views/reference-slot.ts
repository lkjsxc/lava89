// With viewport measurement, near, uncovered slots acquire their card DOM and settled slots
// keep their identity across unrelated row patches.
import { append, type Child, h } from '../shared/h.ts';
import { elementsInBand } from './row-band.ts';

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
export function prepareReferenceSlots(before: HTMLElement, after: HTMLElement): () => void {
  const old = new Map(nodes(before).map((el) => [el.dataset.refSlot, el]));
  const updates: (() => void)[] = [];
  for (const next of nodes(after)) {
    const previous = old.get(next.dataset.refSlot);
    if (!previous) continue;
    old.delete(next.dataset.refSlot);
    const a = slots.get(previous);
    const b = slots.get(next);
    if (!a || !b) continue;
    if (a.signature === b.signature) {
      updates.push(() => next.replaceWith(previous));
    } else {
      // A late result changes one slot, not its neighbors. Hold its previous height until the new card draws.
      const height = previous.getBoundingClientRect().height;
      if (height > 0) updates.push(() => (next.style.minHeight = `${height}px`));
    }
  }
  return () => updates.forEach((update) => update());
}

function behindFold(el: HTMLElement, rect: DOMRect): boolean {
  const fold = el.closest('.content.folded');
  return Boolean(fold && rect.top >= fold.getBoundingClientRect().bottom);
}

/** One frame at a time, in reading order. IDs are bounded independently of total card count. */
export function syncReferenceSlots(
  root: HTMLElement,
  viewport: HTMLElement,
  list?: HTMLElement,
): {
  ids: string[];
  previews: string[];
  more: boolean;
} {
  if (document.hidden) return { ids: [], previews: [], more: false };
  const bounds = viewport.getBoundingClientRect();
  const ids = new Set<string>();
  const previews = new Set<string>();
  const work: HTMLElement[] = [];
  let more = false;
  if (!bounds.height) return { ids: [], previews: [], more };
  const margin = Math.max(400, bounds.height);
  for (const el of elementsInBand(
    root,
    `${selector}, [data-previews]`,
    bounds.top - margin,
    bounds.bottom + margin,
    list,
  )) {
    if (el.closest('[data-preview-scope]') !== root) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.height || behindFold(el, rect)) continue;
    const preview = el.dataset.previews;
    if (
      preview &&
      previews.size < 32 &&
      rect.bottom >= bounds.top - 400 &&
      rect.top <= bounds.bottom + 400 &&
      (!el.matches('.note') || el.querySelector('.content'))
    )
      previews.add(preview);
    const ref = el.dataset.refSlot;
    if (
      ref === undefined ||
      rect.bottom < bounds.top - bounds.height ||
      rect.top > bounds.bottom + bounds.height
    )
      continue;
    if (ids.size < 32 && ref) ids.add(ref);
    if (!slots.get(el)?.draw) continue;
    if (work.length < BATCH) work.push(el);
    else more = true;
  }
  if (work.length) {
    for (const el of work) {
      const slot = slots.get(el);
      const draw = slot?.draw;
      if (!slot || !draw) continue;
      slot.draw = undefined;
      el.replaceChildren();
      append(el, [draw()]);
      el.style.removeProperty('min-height');
    }
    // Let folding and preview wants remeasure once, not once per card.
    for (const row of new Set(work.map((el) => el.closest('.note') ?? el)))
      row.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
  }
  return { ids: [...ids], previews: [...previews], more };
}
