// Referenced posts drawn as posts (docs/design.md, Embedded posts): the quote card for a post that is there, a
// quiet card of the same place while it is looked for, one truthful line when it is gone. The engine resolves the
// target and the card shares the quote's own fetch and cache; nothing here asks for anything.
import type { Quote, Segment } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { referenceText } from '../shared/reference-label.ts';
import { planReferences, type Target } from '../shared/reference-post.ts';
import { quoteCard } from './note-quote.ts';
import type { ViewEnv } from './registry.ts';

const GONE = new Set<Quote['state']>(['missing', 'error', 'deleted', 'expired']);

function card(s: Target, env: ViewEnv, owner: string): HTMLElement {
  const { quote } = s;
  if (!GONE.has(quote.state)) return quoteCard(quote, env, owner);
  // The line says what is true; the old full label stays as the accessible name and the tooltip.
  const label = referenceText(s);
  return h(
    'div',
    { class: 'refgone', role: 'note', 'aria-label': label, title: `${label}\nnostr:${s.bech32}` },
    t('ref.gone'),
  );
}

export type Embedded = { readonly inline: readonly Segment[]; readonly cards: HTMLElement | null };

/** `drawn`: ids of the posts a card beside this body already shows. `owner`: the row the cards belong to. */
export function embedReferences(
  list: readonly Segment[],
  env: ViewEnv,
  owner: string,
  drawn?: ReadonlySet<string>,
): Embedded {
  const plan = planReferences(list, drawn);
  if (!plan.shown.length) return { inline: plan.inline, cards: null };
  const box = h(
    'div',
    { class: 'refcards' },
    plan.shown.map((s) => card(s, env, owner)),
  );
  if (plan.hidden.length) {
    const more = h(
      'button',
      {
        class: 'refmore',
        'aria-expanded': 'false',
        onclick: (e) => {
          e.stopPropagation();
          more.replaceWith(...plan.hidden.map((s) => card(s, env, owner)));
          box.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
        },
      },
      t('ref.more', { n: plan.hidden.length }),
    );
    box.append(more);
  }
  return { inline: plan.inline, cards: box };
}
