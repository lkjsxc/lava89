import type { PatchOp, Row } from '../engine/protocol.ts';
import { timelineSound } from '../shared/sound-policy.ts';
import { offerSound } from '../shared/sounds.ts';
import type { ViewEnv } from './registry.ts';

export type FeedSound = { el: HTMLElement; env: ViewEnv; kind: string; ready(): boolean };
const timeline = new Set([
  'home',
  'their-home',
  'global',
  'custom',
  'hashtag',
  'channel',
  'relay',
  'profile',
  'search',
]);

export function createFeedSound({ el, env, kind, ready }: FeedSound) {
  // At most one verification slice plus a burst of messages. These ids are transient
  // hints, never a history ledger or a source of truth for what appears in the feed.
  const arrivals = new Map<string, number>();
  const active = () =>
    timeline.has(kind) &&
    ready() &&
    env.visible.get() &&
    el.isConnected &&
    !!el.closest('.pane.cur') &&
    document.visibilityState === 'visible' &&
    env.settings.get().soundOn &&
    env.settings.get().soundTimeline;
  function rowSound(row: Row): boolean {
    if (row.kind !== 'note') return false;
    const time = arrivals.get(row.id);
    arrivals.delete(row.id);
    return timelineSound({
      live: time !== undefined && performance.now() - time < 2000,
      own: row.mine.own || row.author.pubkey === env.engine.me(),
      muted: !!row.hidden || !!row.revealed,
      focused: active(),
      visible: document.visibilityState === 'visible',
      enabled: env.settings.get().soundOn && env.settings.get().soundTimeline,
    });
  }
  return {
    live(id: string) {
      if (!active()) return arrivals.clear();
      if (arrivals.size >= 128) {
        const first = arrivals.keys().next().value;
        if (first !== undefined) arrivals.delete(first);
      }
      arrivals.set(id, performance.now());
    },
    rows(rows: readonly Row[]) {
      if (!active()) return arrivals.clear();
      let sound = false;
      for (const row of rows) sound = rowSound(row) || sound;
      if (sound) offerSound('bubble');
    },
    patch(ops: readonly PatchOp[]) {
      if (!active()) return arrivals.clear();
      let sound = false;
      for (const op of ops)
        if (op.op === 'insert') for (const row of op.rows) sound = rowSound(row) || sound;
      if (sound) offerSound('bubble');
    },
    clear: () => arrivals.clear(),
  };
}
