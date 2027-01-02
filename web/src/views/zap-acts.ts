// What a reader can do on a zap where it is a row of its own (owner Post 418302): the same Reply and ⋯ as in
// Notifications (act-controls.ts), on the zap itself. An anonymous or private zap names nobody to answer, so its row
// has none.
import type { ActRef, EventContextLink, NoteRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { actControls } from './act-controls.ts';
import { withCountActions } from './count-actions.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import type { ViewEnv } from './registry.ts';
import { zapSubject } from './zap-subject.ts';

const momentOf = (act: ActRef) =>
  act.at === undefined ? {} : { moment: { actor: act.actor, at: act.at } };

/** The end of a zap in a list: what was zapped, then the zap's controls at the right end. They share a line with words
 * (a zap of a person, a post that is not here) and stand under a card. */
export function zapFoot(
  link: EventContextLink | undefined,
  act: ActRef | undefined,
  env: ViewEnv,
  queueImage?: NoteImageQueue,
): HTMLElement[] {
  const what = zapSubject(link, env, queueImage);
  const controls = act ? actControls(act, env, { placement: 'line', ...momentOf(act) }) : null;
  if (link?.state !== 'ok') return [h('div', { class: 'zfoot' }, what, controls)];
  return controls ? [what, h('div', { class: 'zfoot' }, controls)] : [what];
}

const drawn = new WeakMap<HTMLElement, string>();
/** Under a zap drawn as a note (the focus of its thread). A quiet reference has them beside its words instead. */
export function zapActions(
  row: NoteRow,
  env: ViewEnv,
  actions: HTMLElement,
  reference: boolean,
): HTMLElement | null {
  const act = row.selfAct;
  if (act?.type !== 'zap' || reference) return null;
  // The same zap keeps its buttons, and the keyboard's place on them, through the thread's redraws.
  const now = JSON.stringify([act, env.engine.me()]);
  if (drawn.get(actions) === now) return actions;
  drawn.set(actions, now);
  const reply = (): void => {
    if (!env.reply?.(row)) env.open('thread', { id: act.id, reply: true });
  };
  actions.replaceChildren(actControls(act, env, { focus: { reply }, ...momentOf(act) }));
  return actions;
}

/** A zap has no reaction button (owner Post 499585). In its own thread the reactions it already has are chips under it, so
 * one sent from another client or before can be seen, and the reader's own taken back. */
export function withZapReactions(row: NoteRow, env: ViewEnv): NoteRow {
  if (row.selfAct?.type !== 'zap') return row;
  const { reactions } = withCountActions(row.selfAct, env.engine.accounts.get().active ?? '');
  const { eventKind: _, ...note } = row;
  return { ...note, reactions, counts: { ...row.counts, reposts: 0 } };
}
