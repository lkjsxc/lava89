// Nested quotes as the engine's bounded event tree (crates/lava89-core/src/engine/wire/event_context.rs).
import type { EventContextLink, NoteRow } from '../protocol.ts';
import { noteRow } from './rows.ts';
import type { MNote, World } from './world.ts';

/** The quotes under a note as the engine sends them: each with its own row, `depth` edges down, then a cut. */
export function quoteContext(
  w: World,
  n: MNote,
  me: string,
  depth: number,
): readonly EventContextLink[] | undefined {
  const target = n.quote ? w.byId.get(n.quote) : undefined;
  if (!target || target.hidden || w.isMuted(target)) return;
  const edge = { id: target.id, relation: 'quote' } as const;
  if (depth === 0) return [{ ...edge, state: 'cut' }];
  const note: NoteRow = {
    ...noteRow(w, target, { me, reposts: false, embedded: true }),
    quotes: [],
    replyTo: undefined,
    eventContext: quoteContext(w, target, me, depth - 1),
  };
  return [{ ...edge, state: 'ok', note }];
}
