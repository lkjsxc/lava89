// Follows a signed post in the engine's outbox until a relay has it, it is refused, or the reader removes it.
import { type Box, type ChannelDraft, unwatch, type Watch } from './compose-outbox-state.ts';
import { ownPublished } from './own-published.ts';
import { postStatus } from './post-timing.ts';
import type { ViewEnv } from './registry.ts';

export function followSignedNote(
  item: ChannelDraft,
  box: Box,
  env: ViewEnv,
  callbacks: {
    remove(item: ChannelDraft): void;
    update(item: ChannelDraft): void;
    delivered: Watch['delivery'];
  },
): void {
  const { remove, update, delivered } = callbacks;
  const noteKey = item.noteKey;
  box.drawn.delete(item); // A new send draws a new row.
  if (!noteKey || box.noteWatches.has(item)) return;
  const drawn = (id: string): void => {
    if (item.signed || box.drawn.get(item) === id) return;
    box.drawn.set(item, id), update(item);
  };
  const off = env.engine.noteOutbox?.watch(
    item.as,
    noteKey,
    (state) => {
      if (!state) {
        if (item.discarding) return remove(item);
        if (box.busy.has(item) || item.lost) return;
        if (item.signed && item.delivery?.some((r) => r.state === 'ok')) return remove(item);
        item.notePhase = item.retryReady = undefined;
        // Keep watching a signed post: the record can turn up once its account is loaded.
        if (item.signed) {
          item.lost = true;
          if (box.latest === item)
            delivered(item.draft, item.delivery ?? [], true, undefined, item.signed);
        } else (item.noteKey = undefined), unwatch(item, box); // A reload can interrupt an unsigned draft.
        update(item);
        return;
      }
      item.lost = undefined;
      item.signed = state.id;
      postStatus(item.timing, state.phase, state.id);
      if (state.phase === 'discarded') return remove(item);
      if (state.phase === 'sent') {
        ownPublished(item.as);
        if (box.latest === item || !box.latest)
          delivered(
            item.draft,
            state.delivery,
            true,
            undefined,
            state.id,
            undefined,
            undefined,
            item.timing,
          );
        return remove(item);
      }
      if (
        item.notePhase === state.phase &&
        item.retryReady === state.retryReady &&
        item.attempts === state.attempts &&
        (state.phase === 'sending' ||
          JSON.stringify(item.delivery) === JSON.stringify(state.delivery))
      )
        return;
      item.notePhase = state.phase;
      item.retryReady = state.retryReady;
      if (state.phase === 'refused' && !state.retryReady) unwatch(item, box);
      item.attempts = state.attempts;
      if (state.phase !== 'sending') {
        item.delivery = state.delivery;
        if (box.latest === item || !box.latest)
          delivered(
            item.draft,
            state.delivery,
            true,
            undefined,
            state.id,
            undefined,
            state.phase === 'retrying' && !state.retryReady ? state.attempts : undefined,
            item.timing,
          );
      }
      update(item);
    },
    drawn,
  );
  if (off) box.noteWatches.set(item, off);
}
