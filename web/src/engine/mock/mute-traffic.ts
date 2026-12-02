import type { Action } from '../protocol.ts';
import type { Core } from './engine.ts';

export function editMutes(
  core: Core,
  action: Extract<Action, { a: 'mute' | 'mute.edit' }>,
): 'too-large' | 'unchanged' | 'changed' {
  const { state } = core.world;
  const edits = action.a === 'mute' ? [action] : action.edits;
  if (!edits.length || edits.length > 64) return 'too-large';
  let changed = false;
  for (const edit of edits) {
    const key = JSON.stringify(edit.target);
    const same = (m: (typeof state.mutes)[number]): boolean => JSON.stringify(m) === key;
    const exists = state.mutes.some(same);
    const old = state.muteVisibility.get(key) ?? 'public';
    const visibility = edit.visibility ?? old;
    if (edit.on === exists && (!edit.on || visibility === old)) continue;
    changed = true;
    state.mutes = state.mutes.filter((m) => !same(m));
    state.muteVisibility.delete(key);
    if (edit.on) {
      state.mutes.unshift(edit.target);
      state.muteVisibility.set(key, visibility);
    }
  }
  if (!changed) return 'unchanged';
  core.resync(
    undefined,
    edits.some((edit) => edit.target.k === 'person'),
  );
  return 'changed';
}
