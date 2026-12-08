import { kv } from '../shared/storage.ts';
import { loadViewState } from '../shared/view-state.ts';
import { type Box, boxes, type ChannelDraft } from './compose-outbox-state.ts';
import { dispatchDraft } from './compose-submit.ts';

type SavedBox = { id: string; drafts: ChannelDraft[]; submitted?: string[] };

function loadOutbox(view: string, legacy: ChannelDraft[]): SavedBox {
  const saved = loadViewState<SavedBox>(view);
  const drafts = structuredClone(saved.drafts ?? legacy);
  const box = { ...saved, id: saved.id ?? crypto.randomUUID(), drafts };
  if (!saved.id || drafts.some((item) => !item.homeKey)) {
    for (const item of drafts) item.homeKey ??= item.noteKey ?? crypto.randomUUID();
    kv.set(`view:${view}`, box);
  }
  return box;
}

export function openOutbox(viewKey: string, legacy: ChannelDraft[]): Box {
  const saved = loadOutbox(viewKey, legacy);
  const existing = boxes.get(saved.id);
  if (existing) {
    existing.viewKey = viewKey;
    return existing;
  }
  const box: Box = {
    id: saved.id,
    viewKey,
    drafts: saved.drafts,
    busy: new Set(),
    waiting: new Set(),
    signers: new Map(),
    listeners: new Set(),
    watches: new Map(),
    noteWatches: new Map(),
    drawn: new WeakMap(),
  };
  boxes.set(box.id, box);
  return box;
}

export function claimDraft(box: Box, item: ChannelDraft): 'submitted' | 'saved' | undefined {
  const prior = loadViewState<SavedBox>(box.viewKey);
  if (
    prior.submitted?.includes(item.homeKey!) ||
    prior.drafts?.some((draft) => draft.homeKey === item.homeKey)
  )
    return 'submitted';
  if (Math.max(box.drafts.length, prior.drafts?.length ?? 0) >= 20) return;
  if (writeOutbox(box, item, false, true)) return 'saved';
}

export function keepDraft(box: Box, item: ChannelDraft): boolean {
  if (!writeOutbox(box, item)) return false;
  box.drafts.push(item);
  return true;
}

export function beginPendingDraft(
  box: Box,
  item: ChannelDraft,
  draw: () => void,
  start: () => void,
  duplicate: () => void,
  failed: () => void,
): void {
  const view = box.viewKey;
  const dispatch = `${view}:dispatch`;
  const key = item.homeKey!;
  const settle = (run: () => void): void => {
    box.busy.delete(item);
    if (box.drafts.includes(item)) run();
  };
  box.busy.add(item);
  draw();
  dispatchDraft(
    view,
    () => {
      const saved = loadViewState<SavedBox>(view);
      const { keys = [] } = loadViewState<{ keys: string[] }>(dispatch);
      if (
        saved.id !== box.id ||
        keys.includes(key) ||
        !saved.drafts?.some((draft) => draft.homeKey === key)
      ) {
        settle(duplicate);
        return true;
      }
      // Separate from the outbox so an editing page cannot replace this receipt.
      if (!kv.persist(`view:${dispatch}`, { keys: [...keys.slice(-63), key] })) return false;
      settle(start);
      return true;
    },
    () => settle(failed),
  );
}

/** Write only this draft so a second page cannot overwrite the rest of the outbox. */
export function writeOutbox(
  box: Box,
  item: ChannelDraft,
  removed = false,
  submitted = false,
): boolean {
  const saved = loadViewState<SavedBox>(box.viewKey);
  if (saved.id !== box.id) return false;
  const drafts = [...(saved.drafts ?? [])];
  const index = drafts.findIndex((prior) => prior.homeKey === item.homeKey);
  if (index >= 0) drafts.splice(index, 1, ...(removed ? [] : [item]));
  else if (!removed) drafts.push(item);
  const recent = saved.submitted ?? [];
  // Bound the receipt for an input left open in another page after it was moved to the outbox.
  const keys = submitted && item.homeKey ? [...recent.slice(-63), item.homeKey] : recent;
  return kv.persist(`view:${box.viewKey}`, { id: box.id, drafts, submitted: keys });
}
