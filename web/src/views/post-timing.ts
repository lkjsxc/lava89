// One record per retained draft or latest composer result. No note body, key,
// signer payload or relay error text is copied.
import type { EngineStats } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { copy, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type PostTiming = {
  click: number;
  signer?: string;
  dispatch?: number;
  signerRequest?: number;
  signerCall?: number;
  signerReply?: number;
  signedAt?: number;
  id?: string;
  status?: string;
  statusAt?: number;
};

export function postStatus(trace: PostTiming | undefined, status: string, id?: string): void {
  if (!trace) return;
  trace.id ??= id;
  if (trace.status !== status) {
    trace.status = status;
    trace.statusAt = Date.now();
  }
}

export function formatPostTiming(trace: PostTiming, stats?: EngineStats): string {
  const lines = [
    'lava89 post timing (epoch milliseconds)',
    ...Object.entries(trace).map(([stage, value]) => `${stage}: ${value}`),
  ];
  const attempts = stats?.recentPublications?.filter((p) => p.id === trace.id && p.kind === 1);
  if (!attempts?.length) lines.push('Worker route timing: unavailable');
  for (const attempt of attempts ?? []) {
    lines.push(`Publication staged: ${attempt.at}`);
    for (const route of attempt.timing ?? []) {
      const wire = route.wire;
      lines.push(
        `[${route.routeIndex}] ${route.url}: EVENT first=${wire.firstEvent} last=${wire.lastEvent} count=${wire.events}; OK first=${wire.firstOk} last=${wire.lastOk} accepted=${wire.accepted}`,
      );
    }
    // The list includes routes where no EVENT reached the socket.
    for (const [index, route] of attempt.deliveries.entries())
      lines.push(`[${index}] ${route.url}: ${route.state}`);
  }
  return lines.join('\n');
}

/** The send log exists to report a slow or stuck send (commit 4fad75ed1). A note a relay accepted within
 *  SLOW_SEND_MS has nothing to report, so its result line does not offer the log; a pending, retrying or slow send
 *  does, and so does every retained draft in the outbox. */
export const SLOW_SEND_MS = 5000;
export const sendWorthReporting = (accepted: boolean, ms?: number, retrying?: number): boolean =>
  !accepted || retrying !== undefined || ms === undefined || ms >= SLOW_SEND_MS;

/** A draft no relay has accepted yet (pending, retrying, refused or failed) always offers its send log, wherever it
 *  is drawn: the composer's outbox row and its Home row use this one rule. */
export const draftLog = (env: ViewEnv, trace: PostTiming | undefined): HTMLElement | null =>
  timingButton(env, trace);

export function timingButton(env: ViewEnv, trace: PostTiming | undefined): HTMLElement | null {
  if (!trace) return null;
  return h(
    'button',
    {
      type: 'button',
      class: 'btn muted',
      onclick: () => {
        const record = env.engine.stats().then(
          (stats) => formatPostTiming(trace, stats),
          () => formatPostTiming(trace),
        );
        // Keep clipboard permission tied to the reader's click, even if the
        // Worker is asleep and the stats request takes its four-second deadline.
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
          const item = new ClipboardItem({
            'text/plain': record.then((value) => new Blob([value], { type: 'text/plain' })),
          });
          void navigator.clipboard.write([item]).then(
            () => toast(env.layer, t('copied')),
            () => toast(env.layer, t('copyFailed')),
          );
        } else void record.then((value) => copy(env, value));
      },
    },
    t('compose.copyTiming'),
  );
}
