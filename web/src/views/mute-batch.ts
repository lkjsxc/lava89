// Mute edits made within a moment of each other go out as one `mute.edit` (one kind-10000 publish), and the
// reader sees each choice at once: `pending` holds what was chosen until the engine's rows say the same.
import type { MuteEdit, MuteRow, MuteTarget } from '../engine/protocol.ts';

export const targetKey = (target: MuteTarget): string => JSON.stringify(target);
export const BATCH_MS = 400;
const MOST = 64; // the engine accepts at most this many edits in one mute.edit

export type MuteBatch = {
  /** Queue an edit (the last one for a target wins); `changed` runs now so the list can show it. */
  push(edit: MuteEdit): void;
  /** What the reader chose and the engine has not confirmed yet. */
  pending: ReadonlyMap<string, MuteEdit>;
  /** Send now what is queued (also when the view closes). */
  flush(): void;
  /** Fresh rows have arrived: choices the engine has answered are now in them. */
  settle(): void;
  /** The rows as the reader chose them: pending removals gone, pending choices applied, pending adds added. */
  view(rows: readonly MuteRow[]): MuteRow[];
  dispose(): void;
};

export function createMuteBatch(
  send: (edits: readonly MuteEdit[]) => Promise<boolean>,
  changed: () => void,
): MuteBatch {
  const queued = new Map<string, MuteEdit>(); // bound: MOST per send; extra edits start the next one
  const pending = new Map<string, MuteEdit>(); // bound: the edits of one second or so
  const answered = new Set<MuteEdit>(); // bound: the edits sent and not yet seen in rows
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const edits = [...queued.values()].slice(0, MOST);
    if (!edits.length) return;
    for (const e of edits) queued.delete(targetKey(e.target));
    void send(edits).then((ok) => {
      // Accepted: the choice stays shown until the next rows carry it. Refused: it shows as it was.
      for (const e of edits) {
        if (ok) answered.add(e);
        else if (pending.get(targetKey(e.target)) === e) pending.delete(targetKey(e.target));
      }
      changed();
    });
    if (queued.size) timer = setTimeout(flush, BATCH_MS);
  };
  return {
    pending,
    push(edit) {
      const key = targetKey(edit.target);
      queued.set(key, edit);
      pending.set(key, edit);
      changed();
      clearTimeout(timer);
      timer = setTimeout(flush, BATCH_MS);
    },
    flush,
    settle() {
      for (const e of answered)
        if (pending.get(targetKey(e.target)) === e) pending.delete(targetKey(e.target));
      answered.clear();
    },
    view(rows) {
      const out = rows.flatMap((r) => {
        const edit = pending.get(targetKey(r.target));
        if (!edit) return [r];
        if (!edit.on) return [];
        return [edit.visibility ? { ...r, visibility: edit.visibility } : r];
      });
      const have = new Set(rows.map((r) => targetKey(r.target)));
      for (const [key, edit] of pending)
        if (edit.on && !have.has(key))
          out.unshift({
            kind: 'mute',
            key: `pending:${key}`,
            target: edit.target,
            ...(edit.visibility ? { visibility: edit.visibility } : {}),
          });
      return out;
    },
    dispose() {
      flush();
    },
  };
}
