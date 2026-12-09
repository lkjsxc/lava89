// One record per send, kept for Settings › About › "Copy for a report". No note body, key,
// signer payload or relay error text is copied.
import type { EngineStats } from '../engine/protocol.ts';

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

/** The send log exists to report a slow or stuck send (commit 4fad75ed1). It is not a button on the post any more
 *  (owner Post 196288, 2026-12-10: unneeded buttons on posts): Settings › About › "Copy for a report" adds this
 *  session's last RECENT_SENDS records, so a reader can still hand it over. */
export const RECENT_SENDS = 5;
const recent: PostTiming[] = [];

/** Keep one send's record for the report, newest last. */
export function rememberSend(trace: PostTiming): void {
  const at = recent.indexOf(trace);
  if (at >= 0) recent.splice(at, 1);
  recent.push(trace);
  if (recent.length > RECENT_SENDS) recent.shift();
}

/** This session's send records as report text; empty when nothing was sent. */
export function sendLogs(stats?: EngineStats): string {
  return recent.map((trace) => formatPostTiming(trace, stats)).join('\n\n');
}

/** Test seam: forget the records. */
export const forgetSends = (): void => void recent.splice(0);
