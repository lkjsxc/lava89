// The people of one follow pack: the `list` source for the pack's address (person rows in the pack's order, at most
// 500). The engine loads names and faces for the rows around its window, so the view moves that window to the rows
// on screen as the reader scrolls; rows already received keep their place and only change in place.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { PersonRow, Row, SubState } from '../engine/protocol.ts';
import type { ViewEnv } from './registry.ts';

const ALL = 500; // The engine's member bound (follow_packs::MEMBERS).
const AROUND = 30; // Rows on each side of the one on screen whose profiles the engine loads.

const people = (rows: readonly Row[]): PersonRow[] =>
  rows.filter((r): r is PersonRow => r.kind === 'person');

export type Members = ReturnType<typeof createMembers>;
export function createMembers(env: ViewEnv, address: string, changed: () => void) {
  let sub: Subscription | undefined;
  let near: string | undefined;
  const m = {
    rows: [] as readonly PersonRow[],
    state: undefined as SubState | undefined,
    /** The whole list has arrived once. */
    loaded: false,
    open(account: string): void {
      sub?.close();
      m.rows = [];
      m.state = undefined;
      m.loaded = false;
      near = undefined;
      sub = env.engine.open(
        { source: 'list', tag: address, account: account || undefined },
        {
          rows(rows, top, bottom) {
            const got = people(rows);
            if (top && bottom) {
              m.rows = got;
              m.loaded = true;
            } else {
              // A window around the rows on screen: newer copies of rows already listed.
              const fresh = new Map(got.map((r) => [r.key, r]));
              m.rows = m.rows.map((r) => fresh.get(r.key) ?? r);
            }
            changed();
          },
          patch(ops) {
            m.rows = people(applyOps(m.rows, ops));
            changed();
          },
          state(s) {
            m.state = s;
            changed();
          },
        },
      );
      sub.window('top', 0, ALL);
      sub.visible(env.visible.get());
    },
    /** The row at the top of the screen: profiles load around it. */
    reading(key: string): void {
      if (!sub || !m.loaded || key === near) return;
      const at = m.rows.findIndex((r) => r.key === key);
      const was = m.rows.findIndex((r) => r.key === near);
      if (at < 0 || (near === undefined && at < AROUND) || Math.abs(at - was) < AROUND / 2) return;
      near = key;
      sub.window({ key }, AROUND, AROUND);
    },
    visible: (on: boolean): void => sub?.visible(on),
    close(): void {
      sub?.close();
      sub = undefined;
    },
  };
  return m;
}
