// Muted is hidden, not gone, and drawn the same calm way everywhere (docs/design.md "Muted notes"). Pure, tested.
// - A timeline skips notes hidden because the reader muted them: no placeholder.
// - A muted person's profile has one "Muted · Show" bar under its header.
// - Muted replies of a thread collapse to one line each run: "1 muted reply · Show".
// Show is per view (kept with the tab) and asks the engine to show those notes in this view only; it never edits a
// mute list. While shown, the line says Hide and the notes are drawn as ordinary notes (no per-note "Shown" line).
import type { NoteRow, Row } from '../engine/protocol.ts';

/** A line that stands for muted notes the reader has not asked to see, or that heads those just shown. */
export type MutedLine = {
  readonly kind: 'muted-line';
  readonly key: string;
  readonly of: 'profile' | 'replies';
  readonly n: number;
  readonly shown: boolean;
  /** The keys the line shows or hides: hidden notes to show, shown ones to hide again. */
  readonly keys: readonly string[];
  /** The first note the line stands for, which places it in a thread's rail. */
  readonly first?: NoteRow;
};

const MUTED = /^muted-(person|thread|word|hashtag)$/;
export const mutedReason = (reason: string | undefined): boolean => MUTED.test(reason ?? '');
/** Hidden by the reader's own mute and not yet shown. */
export const isMutedHidden = (r: Row): r is NoteRow =>
  r.kind === 'note' && mutedReason(r.hidden?.reason) && r.hidden?.revealable === true;
/** Shown on purpose although the reader muted it. */
export const isMutedShown = (r: Row): r is NoteRow =>
  r.kind === 'note' && mutedReason(r.revealed?.reason);

const calm = (r: NoteRow): NoteRow => ({ ...r, revealed: undefined });

export type MutedMode = 'timeline' | 'profile' | 'thread';
export const modeOf = (kind: string): MutedMode =>
  kind === 'thread' ? 'thread' : kind === 'profile' ? 'profile' : 'timeline';

type Item = { readonly kind: string; readonly key: string };
const row = (i: Item): Row => i as unknown as Row;

/** What to draw for these rows. `showing`: the reader pressed Show in this view. */
export function planMuted<T extends Item>(
  mode: MutedMode,
  items: readonly T[],
  showing: boolean,
): (T | MutedLine)[] {
  if (mode === 'timeline') return items.filter((i) => !isMutedHidden(row(i)));
  const out: (T | MutedLine)[] = [];
  if (mode === 'profile') {
    const head = items.map(row).find((r) => r.kind === 'profile');
    const keys = items
      .filter((i) => (showing ? isMutedShown(row(i)) : isMutedHidden(row(i))))
      .map((i) => i.key);
    for (const i of items) {
      if (isMutedHidden(row(i))) continue;
      out.push(isMutedShown(row(i)) ? (calm(row(i) as NoteRow) as unknown as T) : i);
      if (head?.kind === 'profile' && row(i) === head && head.muted)
        out.push({
          kind: 'muted-line',
          key: 'muted:profile',
          of: 'profile',
          n: keys.length,
          shown: showing,
          keys,
        });
    }
    return out;
  }
  // thread: each run of muted replies is one line
  let run: NoteRow[] = [];
  const close = (): void => {
    const [first] = run;
    if (!first) return;
    const shown = isMutedShown(first);
    out.push({
      kind: 'muted-line',
      key: `muted:${first.key}`,
      of: 'replies',
      n: run.length,
      shown,
      keys: run.map((r) => r.key),
      first,
    });
    if (shown) out.push(...run.map((r) => calm(r) as unknown as T));
    run = [];
  };
  for (const i of items) {
    const r = row(i);
    const grouped =
      r.kind === 'note' && r.thread?.role === 'reply' && (isMutedHidden(r) || isMutedShown(r));
    if (grouped && run.length && isMutedShown(run[0] as NoteRow) !== isMutedShown(r as NoteRow))
      close();
    if (grouped) run.push(r as NoteRow);
    else close(), out.push(i);
  }
  close();
  return out;
}
