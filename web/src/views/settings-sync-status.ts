// The status line under the layout-sync switch (docs/design.md "Settings"): what the engine's SyncStatus means for the
// reader, and the one thing they can do about it. Only an account that can sync and has sync on gets a line.
import type { SyncStatus } from '../engine/client-sync.ts';
import { relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';

export type SyncAction = 'retry' | 'relays';
export type SyncLine = {
  readonly key: Key;
  readonly vars?: Record<string, string>;
  readonly action?: SyncAction;
  /** Failures read in the text colour; working states stay muted. */
  readonly problem: boolean;
};

const DAY = 86_400_000;

/**
 * The line for `status`, or undefined when there is nothing to say: a status of another account (it says nothing
 * about this one), a disabled or unsupported state (the reason line owns those) or no status yet.
 * `trying` is a Retry the reader just made: the next syncing state reads as a new attempt.
 */
export function syncLine(
  status: SyncStatus | undefined,
  active: string,
  now: number,
  trying = false,
): SyncLine | undefined {
  if (!status || !active || status.account !== active) return undefined;
  switch (status.state) {
    case 'syncing':
      return { key: trying ? 'sync.status.trying' : 'sync.status.syncing', problem: false };
    case 'synced': {
      const at = status.lastSyncedAt;
      if (at === undefined) return { key: 'sync.status.syncedPlain', problem: false };
      if (now - at < 10_000) return { key: 'sync.status.justNow', problem: false };
      return {
        key: now - at < 30 * DAY ? 'sync.status.synced' : 'sync.status.syncedOn',
        vars: { time: relativeTime(at, now, getLang()) },
        problem: false,
      };
    }
    case 'consent-denied':
      return { key: 'sync.status.denied', action: 'retry', problem: true };
    case 'no-write-relays':
      return { key: 'sync.status.noRelays', action: 'relays', problem: true };
    case 'error':
      return { key: 'sync.status.error', action: 'retry', problem: true };
    default:
      return undefined;
  }
}

/**
 * The status line element. It keeps its height whatever it says, so nothing below it moves.
 * `retry` runs the engine's retry; `toRelays` brings the relay list into view.
 */
export function createSyncLine(retry: () => void, toRelays: () => void) {
  const text = h('span', null);
  const action = h('button', { class: 'syncact', onclick: () => run?.() });
  const el = h('div', { class: 'syncline', role: 'status' }, text, action);
  let run: (() => void) | undefined;
  let trying = false;
  let attempted = false; // the retry has been seen syncing
  return {
    el,
    draw(status: SyncStatus | undefined, active: string, on: boolean): void {
      const line = on ? syncLine(status, active, Date.now(), trying) : undefined;
      if (status?.state === 'syncing') attempted = trying;
      else if (attempted) trying = attempted = false;
      el.hidden = !line;
      el.classList.toggle('problem', !!line?.problem);
      text.textContent = line ? t(line.key, line.vars) : '';
      action.hidden = !line?.action;
      if (line?.action) {
        action.textContent = t(line.action === 'retry' ? 'sync.retry' : 'sync.relays');
        run =
          line.action === 'retry'
            ? () => {
                trying = true;
                retry();
              }
            : toRelays;
      }
    },
    /** True while the line shows a time that moves on. */
    ticking: (status: SyncStatus | undefined): boolean => status?.state === 'synced',
  };
}
