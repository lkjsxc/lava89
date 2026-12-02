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
import type { ViewEnv } from './registry.ts';

const GONE = new Set<Quote['state']>(['missing', 'error', 'deleted', 'expired']);

function card(s: Target, env: ViewEnv, owner: string): HTMLElement {
  const { quote } = s;
  if (!GONE.has(quote.state)) return quoteCard(quote, env, owner);
  // The line says what is true; the reference's own words stay as the accessible name and the tooltip.
  const label = referenceText(s);
  return h(
    'div',
    { class: 'refgone', role: 'note', 'aria-label': label, title: `${label}\nnostr:${s.bech32}` },
    t('ref.gone'),
  );
}

export type FlowParts = {
  /** The row's own quote cards, each with its place in the words when it was written there. */
  readonly quotes?: readonly Quote[];
  /** Draws one of the row's own quotes. */
  readonly quote?: (q: Quote) => Child;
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
  const drawn: Child[] = flow.pieces.map((p) =>
    p.k === 'words'
      ? parts.words(p.segments)
      : p.k === 'quote'
        ? (parts.quote?.(p.quote) ?? quoteCard(p.quote, env, owner))
        : h('div', { class: 'refcards' }, card(p.target, env, owner)),
  );
  if (flow.hidden.length) {
    const box = h('div', { class: 'refcards' });
    const more = h(
      'button',
      {
        class: 'refmore',
        'aria-expanded': 'false',
        onclick: (e) => {
          e.stopPropagation();
          more.replaceWith(...flow.hidden.map((s) => card(s, env, owner)));
          box.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
        },
      },
      t('ref.more', { n: flow.hidden.length }),
    );
    box.append(more);
    drawn.push(box);
  }
  return drawn;
}
