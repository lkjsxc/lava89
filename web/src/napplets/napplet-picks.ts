import type { ActivityOutput } from '../engine/activity-types.ts';
import type { Engine } from '../engine/client.ts';
import type { Millis, NappletManifest, Pubkey } from '../engine/protocol.ts';

/** One stable address (or immutable event ID), not one version or reaction. */
export type NappletPick = {
  readonly kind: 'napplet-pick';
  readonly key: string;
  readonly source: 'reacted' | 'followed-author';
  readonly manifest?: NappletManifest;
  readonly resolution: 'ready' | 'loading' | 'unavailable';
  /** Newest first, one entry per followed actor; bounded display sample. */
  readonly reactors: readonly { readonly pubkey: Pubkey; readonly at: Millis }[];
  /** Distinct followed actors in the bounded read, including those not in reactors. */
  readonly reactorCount: number;
  readonly lastReactionAt?: Millis;
};

export type NappletPicksSnapshot = {
  readonly state: 'loading' | 'partial' | 'complete' | 'empty' | 'signed-out';
  /** Ordered by the engine: reacted first, count descending, last reaction descending. */
  readonly picks: readonly NappletPick[];
};

export function watchNappletPicks(
  engine: Engine,
  update: (snapshot: NappletPicksSnapshot) => void,
  _owner?: HTMLElement,
): { visible(on: boolean): void; dispose(): void } {
  let active = false;
  let disposed = false;
  let account = '';
  let generation = 0;
  let release: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = (): void => {
    generation++;
    release?.();
    release = undefined;
    clearInterval(timer);
    timer = undefined;
  };
  const read = (): void => {
    if (!account || !engine.activity || release) return;
    const token = generation;
    let ended = false;
    const close = engine.activity.watch(
      { kind: 'napplet-picks', account, fetch: true, limit: 64 },
      (out: ActivityOutput) => {
        if (disposed || !active || token !== generation || account !== engine.me()) return;
        const picks = out.rows.filter((row): row is NappletPick => row.kind === 'napplet-pick');
        update({
          state: out.failed
            ? 'partial'
            : out.pending
              ? picks.length
                ? 'partial'
                : 'loading'
              : picks.length
                ? 'complete'
                : 'empty',
          picks,
        });
        if (!out.pending) {
          ended = true;
          release = undefined;
        }
      },
    );
    if (!ended && token === generation) release = close;
    else close();
  };
  const refresh = (): void => {
    const key = active ? engine.me() || '' : '';
    if (key === account) {
      if (active && !key) update({ state: 'signed-out', picks: [] });
      return;
    }
    stop();
    account = key;
    if (!active) return;
    update({ state: key ? 'loading' : 'signed-out', picks: [] });
    if (!key) return;
    read();
    timer = setInterval(read, 60_000);
  };
  const offAccount = engine.accounts.subscribe(refresh);
  const offReady = engine.info.subscribe(() => {
    if (active) {
      refresh();
      if (account && !release) read();
    }
  });
  return {
    visible(on) {
      if (disposed || active === on) return;
      active = on;
      refresh();
    },
    dispose() {
      disposed = true;
      active = false;
      stop();
      offAccount();
      offReady();
    },
  };
}
