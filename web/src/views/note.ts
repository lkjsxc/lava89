// A note, drawn from the engine's view model exactly as it arrives. A press on a person opens their profile, on the
// text the thread, on the time the author's Home then, on a quoted card the quoted note: the same everywhere.
import type { NoteRow, Quote, Segment } from '../engine/protocol.ts';
import { nappletPostBody } from '../napplets/napplet-post.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { append, type Child, h, syncChildren } from '../shared/h.ts';
import { hasKey, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { readNoteState } from '../shared/note-state.ts';
import { actChip, patchActContext } from './act-context.ts';
import { actControls } from './act-controls.ts';
import { shortMore } from './act-short.ts';
import { articleBody, articleCard, articleMeta, articleTop } from './article-face.ts';
import { contextCard } from './event-context.ts';
import { linkCards } from './link-cards.ts';
import { actionRow, reactionChips } from './note-actions.ts';
import { createNoteBody, fitNote } from './note-fold.ts';
import { genericBody } from './note-generic.ts';
import { hiddenRow, shownLine, warned } from './note-hidden.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { mediaGrid } from './note-media.ts';
import { replyParent } from './note-parent.ts';
import { quoteCard } from './note-quote.ts';
import { compactBody, lookOf, threadClass, threadMark } from './note-thread.ts';
import { deliveryMark, timeOf } from './note-time.ts';
import { stamp } from './note-via.ts';
import { how, nameButton, nipMark, noteFace, plainName, segments } from './parts.ts';
import { flowBody } from './reference-cards.ts';
import type { ViewEnv } from './registry.ts';
import { repostersOf } from './reposters.ts';
import { momentTime } from './their-home.ts';

const drawnBy = new WeakMap<HTMLElement, string>(); // the author each drawn note shows
/** The line over the text has one fixed height and retains its interactive controls during patches. */
function head(
  row: NoteRow,
  env: ViewEnv,
  dated: boolean,
  previous?: HTMLElement,
  authorChanged = true,
): HTMLElement {
  const el = previous ?? h('div', { class: 'nhead' });
  const a = row.author;
  const name = el.querySelector<HTMLButtonElement>(':scope > .name') ?? undefined;
  const nip = el.querySelector(':scope > .nip');
  const badge = el.querySelector(':scope > .badge');
  // Where the tile is too narrow for a bookmark button, a set bookmark is this mark instead.
  const mark =
    el.querySelector<HTMLElement>(':scope > .bmark') ??
    h('span', { class: 'bmark', title: t('note.bookmarked') }, icon('bookmark'));
  mark.hidden = !row.mine.bookmarked;
  syncChildren(el, [
    authorChanged || !name ? nameButton(a, env, 'name', name) : name,
    authorChanged ? nipMark(a) : nip,
    a.bot ? (badge ?? h('span', { class: 'badge' }, t('note.bot'))) : null,
    ...stamp(row, env, timeOf(row, env, dated), el),
    mark,
  ]);
  return el;
}

export function renderNote(
  row: NoteRow,
  env: ViewEnv,
  dated = false,
  options?: { previous?: HTMLElement; lazyFace?: boolean; queueImage?: NoteImageQueue },
): HTMLElement {
  const state = readNoteState(env.instance, row.id);
  if (row.hidden) return hiddenRow(row, env);
  const openThread = (e: MouseEvent): void => {
    if (String(getSelection())) return; // selecting text is not a press
    const title = row.article?.title.trim() || plainName(row.author);
    env.open('thread', { id: row.id, title }, how(e));
  };
  // The count under the note and the "reposted by" line open one and the same list of reposters.
  const actions = h('div', { class: 'acts' });
  const reposters = repostersOf(actions, row, env);
  const kindKey = `kind.${row.eventKind}`;
  const article = row.article;
  // An article's card says what it is in its foot; its thread draws it as a page (docs/articles.md).
  const page = row.thread?.role === 'focus' ? article : undefined;
  const context: Child[] =
    row.eventKind === undefined || article || row.napplet
      ? []
      : [
          h(
            'div',
            { class: 'ctx' },
            t(hasKey(kindKey) ? kindKey : 'kind.other', { n: row.eventKind }),
          ),
        ];
  if (row.pinned) context.unshift(h('div', { class: 'ctx pinmark' }, t('note.pinned')));
  // In a thread what a note answers is in view, and a repost says nothing about the conversation.
  if (row.repostedBy && !(row.act && row.actOn) && !row.thread) {
    const who = attribute(row.repostedBy.actors, row.repostedBy.others);
    const names = who ? nameButton(who.named, env, 'name quiet') : '';
    const namedAct = row.repostedBy.acts?.find((act) => act?.actor.pubkey === who?.named.pubkey);
    const actionAt =
      namedAct?.at ??
      (row.repostedBy.actors.length === 1 && row.repostedBy.others === 0
        ? row.repostedBy.at
        : undefined);
    const moment = actionAt === undefined ? undefined : { actor: who?.named, at: actionAt };
    const more = moreText(who?.more ?? 0);
    const said = `${who ? plainName(who.named) : ''}${more}${t('ctx.reposted')}`;
    const line = h('div', { class: 'ctx rline' });
    const said2 = [shortMore(who?.more ?? 0), t('ctx.reposted')];
    append(line, [
      icon('repost'),
      h('span', { class: 'rwho', title: said }, names),
      reposters ? reposters.line(line, ...said2) : h('span', { class: 'rdid' }, ...said2),
      moment
        ? momentTime(moment, env, {
            referenceAt: dated ? row.repostedBy.at : undefined,
          })
        : null,
      actControls(namedAct, env, { placement: 'line', moment }),
    ]);
    context.push(line);
  }
  const answers = threadMark(row, env);
  if (answers) context.push(answers);
  const shown = shownLine(row, env, () => el);
  if (shown) context.push(shown);
  if (row.channel && (!row.thread || row.thread.role === 'focus')) {
    // A channel message read outside its channel says where it was said, and leads there.
    const { id, name } = row.channel;
    const go = (e: Event): void => {
      e.stopPropagation();
      env.open('channel', { id, title: name || undefined }, how(e as MouseEvent));
    };
    context.push(
      h(
        'div',
        { class: 'ctx chan' },
        h(
          'button',
          { class: 'clip', title: `# ${name || t('view.channel')}`, onclick: go },
          `# ${name || t('view.channel')}`,
        ),
      ),
    );
  }
  const look = lookOf(row);
  // What a reply answers comes last, so its line runs straight into the reply's face.
  const parent = look?.compact ? null : replyParent(row, env);
  if (parent) context.push(parent);
  const allowFold = !row.thread || row.thread.role === 'reply';
  const covered =
    row.cw !== undefined && !env.settings.get().showSensitive && !state.warning && !look?.compact;
  const makeContent = (): HTMLElement => {
    const { unfolded } = readNoteState(env.instance, row.id);
    const words = (list: readonly Segment[]): HTMLElement =>
      h('div', { class: unfolded ? 'text open' : 'text' }, segments(list, env));
    if (row.selfAct)
      return createNoteBody(allowFold, unfolded === true, [
        actChip(row.selfAct, true),
        mediaGrid(row.media, env, plainName(row.author), row.id, options?.queueImage),
        row.eventContext?.map((link) => contextCard(link, env)) ??
          row.quotes.map((q) => quoteCard(q, env, row.id)),
        env.settings.get().linkPreviews ? linkCards(row.previews) : null,
      ]);
    // Each quote stands where it was written (owner, 2026-12-03 05:12 JST). The media keep one grid after the last
    // words, so a note that ends in a quote still shows its own pictures above it.
    const quote = (q: Quote): HTMLElement => {
      const edge = row.eventContextRoot ? undefined : row.eventContext?.find((l) => l.id === q.id);
      return (edge?.state === 'ok' && edge.note.selfAct) ||
        edge?.state === 'cut' ||
        edge?.state === 'cycle'
        ? contextCard(edge, env)
        : quoteCard(q, env, row.id, edge);
    };
    const flow = flowBody(row.segments, env, row.id, { quotes: row.quotes, quote, words });
    const after =
      flow.findLastIndex((c) => c instanceof HTMLElement && c.classList.contains('text')) + 1;
    return createNoteBody(
      allowFold,
      unfolded === true,
      [
        flow.slice(0, after),
        mediaGrid(row.media, env, plainName(row.author), row.id, options?.queueImage),
        flow.slice(after),
        env.settings.get().linkPreviews ? linkCards(row.previews, 'links') : null,
      ],
      false,
      env.settings.get().linkPreviews ? linkCards(row.previews, 'posts') : [],
    );
  };
  const warningChanged = (open: boolean): void => {
    if (open) fitNote(el);
    el.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
  };
  // A covered article keeps its cover and title under the warning too.
  const top = page && row.cw === undefined ? articleTop(page, env) : null;
  const makeBody = (): HTMLElement =>
    article
      ? page
        ? top
          ? articleBody(row, page, env)
          : h('div', {}, articleTop(page, env), articleBody(row, page, env))
        : articleCard(article, env, openThread)
      : row.napplet
        ? nappletPostBody(row, env)
        : row.face?.type === 'generic'
          ? genericBody(row, env, allowFold)
          : makeContent();
  const body = look?.compact
    ? compactBody(row, env)
    : row.cw !== undefined
      ? warned(row, env, covered, makeBody, warningChanged)
      : makeBody();
  const el = h(
    'article',
    {
      class: `note${threadClass(row)}${row.pending ? ' pending' : ''}${page ? ' apage' : ''}`,
      'data-note': row.id,
      'data-send': deliveryMark(row) ?? null,
      'data-previews': row.previews?.length && !look?.compact ? row.id : null,
      'data-instance': env.instance,
    },
    context,
    h(
      'div',
      { class: 'nrow' },
      noteFace(row.author, env, options?.previous, options?.lazyFace),
      h(
        'div',
        { class: 'nmain' },
        top,
        head(row, env, dated),
        page ? articleMeta(row, page, env) : null,
        body,
        look?.compact
          ? actionRow(row, env, false, actions)
          : [actionRow(row, env, true, actions), reactionChips(row, env)],
      ),
    ),
  );
  patchActContext(el, row, env);
  drawnBy.set(el, JSON.stringify(row.author));
  const plain = (e: Event): boolean =>
    !(e.target as Element).closest('button, a, input, textarea, video, audio, .quote, .rparent');
  // A compact note above a thread's focus opens in place first (thread.ts keeps that with the tab).
  const expand = (): unknown =>
    el.dispatchEvent(new CustomEvent('thread-open', { bubbles: true, detail: row.id }));
  el.addEventListener(
    'click',
    (e) => void (plain(e) && (look?.compact ? expand() : openThread(e))),
  );
  // A middle click opens the thread behind (and never starts the browser's autoscroll).
  el.addEventListener('mousedown', (e) => void (e.button === 1 && plain(e) && e.preventDefault()));
  el.addEventListener('auxclick', (e) => void (e.button === 1 && plain(e) && openThread(e)));
  return el;
}

/** The body of a note without what changes all the time (counts, reactions, the reader's own marks) and without
 * its author, whose name and picture arrive after the note does. */
export const bodySig = (row: NoteRow): string =>
  JSON.stringify({
    ...row,
    author: 0,
    pending: 0,
    connecting: 0,
    unconfirmed: 0,
    counts: 0,
    reactions: 0,
    mine: 0,
    act: !!row.act,
    actOn: !!row.actOn,
    repostedBy: row.act && row.actOn ? 0 : row.repostedBy,
  });
/** Updates a drawn note while keeping its interactive controls and reader state in place. */
export function patchNote(el: HTMLElement, row: NoteRow, env: ViewEnv, dated = false): void {
  const main = el.querySelector(':scope > .nrow > .nmain');
  if (!main) return;
  patchActContext(el, row, env);
  el.classList.toggle('pending', row.pending === true);
  const delivery = deliveryMark(row);
  if (delivery) el.dataset.send = delivery;
  else delete el.dataset.send;
  const author = JSON.stringify(row.author);
  const authorChanged = author !== drawnBy.get(el);
  const heading = main.querySelector<HTMLElement>(':scope > .nhead');
  if (heading) head(row, env, dated, heading, authorChanged);
  if (authorChanged) {
    drawnBy.set(el, author);
    const face = noteFace(row.author, env, el);
    if (main.previousElementSibling !== face) main.previousElementSibling?.replaceWith(face);
  }
  const compact = el.classList.contains('th-compact');
  const oldActions = main.querySelector<HTMLElement>(':scope > .acts') ?? undefined;
  const oldChips = main.querySelector<HTMLElement>(':scope > .chips') ?? undefined;
  const acts = actionRow(row, env, !compact, oldActions);
  const chips = compact ? null : reactionChips(row, env, oldChips);
  if (!acts) oldActions?.remove();
  else if (!oldActions) main.append(acts);
  if (!chips) oldChips?.remove();
  else if (!oldChips) main.append(chips);
}
