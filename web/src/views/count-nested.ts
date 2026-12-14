// Optimistic counted actions for every note a list row lets the reader act on: the row's own note, an Activity or
// notification source and target, and the referenced notes drawn inside them with Reply, Repost and ⋯ (owner Post
// 258113). The walk is bounded to the engine's reference depth, so a deep chain cannot make a draw expensive.
import type { EventContextLink, NoteRow } from '../engine/protocol.ts';
import { countActionStamp, withCountActions } from './count-actions.ts';
import type { ListRow } from './feed-draw.ts';

/** Feed context is two edges and thread context three; one more covers a reply parent's own edges. */
const DEPTH = 4;

function project(note: NoteRow, as: string, depth: number): NoteRow {
  let out = withCountActions(note, as);
  if (depth <= 0) return out;
  const parent = note.replyTo;
  if (parent?.state === 'ok' && parent.note) {
    const next = project(parent.note, as, depth - 1);
    if (next !== parent.note) out = { ...out, replyTo: { ...parent, note: next } };
  }
  const links = projectLinks(note.eventContext, as, depth - 1);
  return links === note.eventContext ? out : { ...out, eventContext: links };
}

function projectLinks(
  links: readonly EventContextLink[] | undefined,
  as: string,
  depth: number,
): readonly EventContextLink[] | undefined {
  if (!links) return links;
  let changed = false;
  const out = links.map((link) => {
    if (link.state !== 'ok') return link;
    const note = project(link.note, as, depth);
    if (note === link.note) return link;
    changed = true;
    return { ...link, note };
  });
  return changed ? out : links;
}

/** The row as drawn while presses on any of its notes are pending; the same object when none are. */
export function projectCountActions(row: ListRow, as: string): ListRow {
  if (row.kind === 'note') return project(row, as, DEPTH);
  if (row.kind !== 'notification' && row.kind !== 'following') return row;
  const source = row.source && project(row.source, as, DEPTH);
  const note = row.note && project(row.note, as, DEPTH);
  const eventContext = projectLinks(row.eventContext, as, DEPTH);
  // A notification's reply parent stands in its reference.
  const ref = row.kind === 'notification' ? row.reference : undefined;
  const parent = ref?.state === 'ok' ? project(ref.note, as, DEPTH) : undefined;
  const reference = ref?.state === 'ok' && parent !== ref.note ? { ...ref, note: parent! } : ref;
  if (
    source === row.source &&
    note === row.note &&
    eventContext === row.eventContext &&
    reference === ref
  )
    return row;
  return row.kind === 'notification'
    ? { ...row, source, note, eventContext, reference }
    : { ...row, source, note, eventContext };
}

function collect(note: NoteRow, out: Set<string>, depth: number): void {
  out.add(note.id);
  if (depth <= 0) return;
  if (note.replyTo?.state === 'ok' && note.replyTo.note) collect(note.replyTo.note, out, depth - 1);
  for (const link of note.eventContext ?? [])
    if (link.state === 'ok') collect(link.note, out, depth - 1);
}

/** Every note id in the row that offers counted actions, bounded like the projection. */
export function actionableIds(row: ListRow): Set<string> {
  const out = new Set<string>();
  if (row.kind === 'note') collect(row, out, DEPTH);
  else if (row.kind === 'notification' || row.kind === 'following') {
    if (row.source) collect(row.source, out, DEPTH);
    if (row.note) collect(row.note, out, DEPTH);
    for (const link of row.eventContext ?? [])
      if (link.state === 'ok') collect(link.note, out, DEPTH);
    if (row.kind === 'notification' && row.reference?.state === 'ok')
      collect(row.reference.note, out, DEPTH);
  }
  return out;
}

/** What is pending for the active account on any of these notes; it changes whenever one of them must redraw. */
export const pendingStamp = (as: string, ids: Iterable<string>): string => {
  let stamp = '';
  for (const id of ids) {
    const one = countActionStamp(as, id);
    if (one) stamp += `${id}:${one}`;
  }
  return stamp;
};
