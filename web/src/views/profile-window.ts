import type { Row, SubState } from '../engine/protocol.ts';

/** The profile header is independent of the selected chronological filter. A full account reset
 * supplies no previous rows; a filter window may temporarily have only its retained header. */
export function profileWindow(next: readonly Row[], previous: readonly Row[]): Row[] {
  const header = next.find((r) => r.kind === 'profile') ?? previous[0];
  if (header?.kind !== 'profile') return [...next];
  return [header, ...next.filter((r) => r.kind !== 'profile')];
}

/** A completion message can arrive ahead of the new window's first rows. */
export function profileState(state: SubState | undefined, awaitingRows: boolean) {
  return awaitingRows && state?.phase !== 'failed' ? undefined : state;
}
