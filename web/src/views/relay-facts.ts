import type { RelayRow } from '../engine/protocol.ts';
import { clockOf, countText, dayOf } from '../shared/format.ts';
import { getLang, t } from '../shared/i18n.ts';

export const listed = (r: RelayRow): boolean => r.read || r.write;

/** What is known about a relay, in words: its state first, the relay's own words for an error as they came. */
export function relayFacts(r: RelayRow, now = Date.now()): string {
  const out: string[] = [t(`relay.${r.state}`)];
  // Why it is used or not; an error in the relay's own words already says why it is not answering.
  if (r.why === 'blocked' || (r.why === 'failing' ? !r.error : !listed(r)))
    out.push(t(`relay.why.${r.why}`));
  if (r.error) out.push(r.error);
  if (r.retryAt) {
    const day = dayOf(r.retryAt) === dayOf(now) ? '' : `${dayOf(r.retryAt)} `;
    out.push(t('relay.retry', { time: `${day}${clockOf(r.retryAt)}` }));
  }
  if (r.state === 'connected' && r.latencyMs !== undefined) out.push(`${r.latencyMs} ms`);
  if (r.events) out.push(t('relay.events', { n: countText(r.events, false, getLang()) }));
  return out.join(' · ');
}
