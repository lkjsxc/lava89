// A body read in order (docs/design.md, Embedded posts): its words, and each post card where its reference was
// written (shared/reading-order.ts decides where). A named post is the quote card when it is there, a quiet card of
// the same place while it is looked for, one truthful line when it is gone. The engine resolves the target and the
// card shares the quote's own fetch and cache; nothing here asks for anything.
import type { Quote, Segment } from '../engine/protocol.ts';
import { type Child, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { planFlow } from '../shared/reading-order.ts';
import { referenceText } from '../shared/reference-label.ts';
import type { Target } from '../shared/reference-post.ts';
import { quoteCard } from './note-quote.ts';
import { canMeasureReferenceViewport, quoteSlot } from './reference-slot.ts';
import type { ViewEnv } from './registry.ts';

const GONE = new Set<Quote['state']>(['missing', 'error', 'deleted', 'expired']);

function card(s: Target, env: ViewEnv, owner: string): HTMLElement {
  const { quote } = s;
  if (quote.address?.kind === 'profile' || !GONE.has(quote.state))
    return quoteCard(quote, env, owner);
  // The line says what is true; the reference's own words stay as the accessible name and the tooltip.
  const label = referenceText(s);
  return h(
    'div',
    { class: 'refgone', role: 'note', 'aria-label': label, title: `${label}\nnostr:${s.bech32}` },
    t('ref.gone'),
  );
}

export type FlowParts = {
  readonly lazyReferences?: boolean;
  /** The row's own quote cards, each with its place in the words when it was written there. */
  readonly quotes?: readonly Quote[];
  /** Draws one of the row's own quotes. */
  readonly quote?: (q: Quote) => Child;
  readonly quoteSignature?: (q: Quote) => unknown;
  /** Draws a run of words. */
  readonly words: (list: readonly Segment[]) => Child;
};

/** `owner`: the row the cards belong to. */
export function flowBody(
  list: readonly Segment[],
  env: ViewEnv,
  owner: string,
  parts: FlowParts,
): Child[] {
  const flow = planFlow(list, parts.quotes);
  let lazy = parts.lazyReferences;
  return flow.pieces.map((p) => {
    if (p.k === 'words') return parts.words(p.segments);
    lazy ??= canMeasureReferenceViewport();
    const q = p.k === 'quote' ? p.quote : p.target.quote;
    const key = q.address?.coordinate ?? q.address?.bech32 ?? q.id;
    const draw = () =>
      p.k === 'quote' ? (parts.quote?.(q) ?? quoteCard(q, env, owner)) : card(p.target, env, owner);
    return quoteSlot(
      key,
      p.k,
      JSON.stringify([p, env.settings.get(), parts.quoteSignature?.(q)]),
      draw,
      () =>
        quoteCard(
          {
            id: q.id,
            state: 'loading',
            address: q.address?.kind === 'profile' ? q.address : undefined,
          },
          env,
          owner,
        ),
      lazy,
    );
  });
}
