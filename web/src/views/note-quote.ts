import type { EventContextLink, NoteRow, Quote } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { readNoteState, writeNoteState } from '../shared/note-state.ts';
import { wordsBeside } from '../shared/reading-order.ts';
import { contextCard, contextLine } from './event-context.ts';
import { linkCards } from './link-cards.ts';
import { addressQuote } from './note-address.ts';
import { hiddenText } from './note-hidden.ts';
import { mediaGrid } from './note-media.ts';
import { pollBlock } from './note-poll.ts';
import { faceButton, how, nameButton, plainName, segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { createPress } from './row-pointer.ts';
import { stampTime } from './stamp-time.ts';

export function noteQuoteParts(row: NoteRow, env: ViewEnv) {
  const quoteSignature = (quote: Quote) =>
    row.eventContextRoot ? undefined : row.eventContext?.find((link) => link.id === quote.id);
  return {
    quotes: row.quotes,
    quoteSignature,
    quote(quote: Quote): HTMLElement {
      const edge = quoteSignature(quote);
      return (edge?.state === 'ok' && edge.note.selfAct) ||
        edge?.state === 'cut' ||
        edge?.state === 'cycle'
        ? contextCard(edge, env)
        : quoteCard(quote, env, row.id, edge);
    },
  };
}

export function quoteCard(
  q: Quote,
  env: ViewEnv,
  noteId: string,
  context?: EventContextLink,
): HTMLElement {
  if (q.address) return addressQuote(q, q.address, env);
  if (q.state !== 'ok')
    return h(
      'div',
      { class: q.state === 'loading' ? 'quote muted qloading' : 'quote muted' },
      q.state === 'muted' && q.reason ? hiddenText(q.reason) : t(`quote.${q.state}`),
    );
  const settings = env.settings.get();
  const title = plainName(q.author);
  const open = readNoteState(env.instance, noteId).quotes?.includes(q.id);
  const body = (): HTMLElement => {
    const next = q.nextId;
    // The next quote is drawn under the words, as a card or a line of its own: its link leaves them.
    const under = next
      ? context?.state === 'ok' &&
        context.note.eventContext?.some((e) => e.id === next && e.state === 'ok')
      : q.nextRef !== undefined;
    const words = wordsBeside(
      q.segments,
      (s) => Boolean(under) && s.k === 'ref' && s.bech32 === q.nextRef?.bech32,
    );
    return h(
      'div',
      { 'data-previews': settings.linkPreviews && q.previews?.length ? q.id : null },
      words.length
        ? h('div', { class: 'qtext' }, h('div', null, segments(words, env, true)))
        : null,
      mediaGrid(q.media, env, title, q.id),
      context?.state === 'ok' && context.note.poll ? pollBlock(context.note.poll, env, true) : null,
      linkCards(q.previews, settings),
      context?.state === 'ok'
        ? (context.note.eventContext ?? []).map((edge) => contextCard(edge, env, undefined, true))
        : next === noteId || next === q.id
          ? contextLine(next, 'cycle', env)
          : next
            ? contextLine(next, 'cut', env) // the card's depth ends here: "…", never a "Note · Name" label
            : q.nextRef
              ? h('div', { class: 'clip' }, segments([q.nextRef], env, true))
              : null,
    );
  };
  const cover = (): HTMLElement => {
    const button = h(
      'button',
      { class: 'cw' },
      t('note.cw', { reason: q.cw ?? '' }),
      h('span', { class: 'lnk' }, t('note.show')),
    );
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      writeNoteState(env.instance, noteId, {
        quotes: [...(readNoteState(env.instance, noteId).quotes ?? []), q.id].slice(-16),
      });
      const content = body();
      button.replaceWith(content);
      content.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
    });
    return button;
  };
  const el = h(
    'div',
    { class: 'quote', role: 'link', tabindex: 0 },
    h(
      'div',
      { class: 'qhead' },
      faceButton(q.author, env, 'av sm'),
      nameButton(q.author, env),
      stampTime(q.at, env),
    ),
    q.cw !== undefined && !settings.showSensitive && !open ? cover() : body(),
  );
  const go = (e: MouseEvent | KeyboardEvent): void => {
    e.stopPropagation();
    env.open(
      'thread',
      { id: q.id, title },
      e instanceof MouseEvent ? how(e) : { split: e.shiftKey },
    );
  };
  const press = createPress(el, go);
  el.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button, a, audio, video')) return;
    e.stopPropagation();
    press(e);
  });
  el.addEventListener('keydown', (e) => void (e.target === el && e.key === 'Enter' && go(e)));
  return el;
}
