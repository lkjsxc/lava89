// Two devices of one account, each with its own storage, meeting only at a relay.

import type { LayoutNode } from 'lava89-tiles';
import { afterEach, beforeEach, vi } from 'vitest';
import { createSyncClient } from '../src/engine/client-sync.ts';
import type { SyncRecord, ToEngine } from '../src/engine/protocol.ts';
import { createRecordSync } from '../src/engine/record-sync.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';
import { account, tag } from './sync-page.ts';

export const main = 'layout:main';
export const pane = (id: string, ...tabs: string[]) => ({
  type: 'pane',
  id,
  tabs,
  active: tabs[0],
});
export const row = (sizes: number[], ...children: unknown[]) => ({
  type: 'split',
  id: 'root',
  dir: 'row',
  children,
  sizes,
});
export const start = row([0.5, 0.5], pane('l', 'home', 'docs'), pane('r', 'search', 'stats'));
const record = (first: unknown, second: unknown = pane('x', 'global')) => ({
  version: 1,
  presentation: 'local',
  layouts: [first, second, ...Array(7).fill(null)],
});
let relay: SyncRecord;
let serial = 0;
const publish = (content: unknown, at: number) => {
  relay = { tag, at, id: (++serial).toString(16).padStart(64, '0'), content };
};
export const memory = () => {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
};
const closing: (() => void)[] = [];
/** Only the device in use may have timers due: each step runs with that device's storage. */
export function device(disk = memory()) {
  const use = () => vi.stubGlobal('localStorage', disk);
  use();
  const jobs: Extract<ToEngine, { t: 'sync.request' }>[] = [];
  let online = true;
  let reads = 0;
  let lost = false;
  let dropped = false;
  const client = createSyncClient({
    post(m) {
      if (m.t === 'sync.request') jobs.push(m);
    },
    listen() {},
    close() {},
  });
  const store = createWmStore('wide');
  const sync = createRecordSync(client);
  registerWmSync(sync, store, 'wide');
  sync.session(account, true);
  const close = () => {
    use();
    sync.dispose();
    store.dispose();
  };
  closing.push(close);
  // The Worker's rules: a read returns the winner, a write is signed after the floor it was given.
  const settle = async () => {
    for (let turn = 0; turn < 8; turn++) {
      const job = jobs.shift();
      if (job) {
        const op = job.operation;
        if (op.op === 'read') reads++;
        let records: SyncRecord[] = [];
        if (online && op.op === 'read') records = op.known?.[tag] === relay.id ? [] : [relay];
        else if (online && !dropped && op.op === 'write') {
          const now = Math.floor(Date.now() / 1000);
          const at = Math.max(Math.min(op.intentAt ?? now, now), (op.after?.at ?? -1) + 1);
          publish(op.content, at);
          const { id } = relay;
          client.receive({ t: 'sync.proposed', req: job.req, at, id });
          await vi.advanceTimersByTimeAsync(0);
          records = [relay];
        }
        client.receive({
          t: 'sync.result',
          req: job.req,
          status: online && !((lost || dropped) && op.op === 'write') ? 'ok' : 'offline',
          records: lost && op.op === 'write' ? [] : records,
        });
        if (op.op === 'write') lost = dropped = false;
      }
      await vi.advanceTimersByTimeAsync(0);
    }
  };
  return {
    disk,
    close,
    settle,
    offline: (value: boolean) => {
      online = !value;
    },
    sizes: () => (store.get(main) as { sizes: number[] }).sizes,
    sentReads: () => reads,
    dropWrite: () => {
      dropped = true;
    },
    loseOk: () => {
      lost = true;
    },
    async edit(layout: unknown, key = main) {
      use();
      store.save(key, layout);
      await vi.advanceTimersByTimeAsync(0);
    },
    async look(layout: unknown, key: string) {
      use();
      store.space('main', Number(key.at(-1))).save(layout, true);
    },
    async quiet() {
      use();
      await vi.advanceTimersByTimeAsync(61_000);
      await settle();
    },
    tabs(key = main) {
      return tabsOf(store.get(key) as LayoutNode);
    },
  };
}
export const published = () => (relay.content as { layouts: LayoutNode[] }).layouts;
export const tabsOf = (n?: LayoutNode): string[][] =>
  !n ? [] : n.type === 'pane' ? [[...n.tabs]] : n.children.flatMap(tabsOf);

export function useDevices(): void {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000 });
    publish(record(start), 900_000);
  });
  afterEach(() => {
    for (const close of closing.splice(0)) close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
}
