// One send as the reader sees it, the same in the composer's draft, its status line and Home. Sent needs one relay's
// accepting OK for this exact note, and is said at once; the other relays go on answering quietly. A deadline with no
// acceptance is never Sent. Remote signers retain their ten-second mark; extension stages are transport-owned.
import type { SignerWait } from '../engine/extension-wait.ts';
import type { Account, Delivery, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { failureReason } from './failure-words.ts';

export type SendPhase =
  | 'signing'
  | 'sending'
  | 'sent'
  | 'retrying'
  | 'unconfirmed'
  | 'refused'
  | 'failed';
/** A signer the reader may have to answer. */
export type Asking = 'extension' | 'remote';

export const asking = (signer: Account['signer'] | undefined): Asking | undefined =>
  signer === 'extension' || signer === 'remote' ? signer : undefined;

/** `busy`: the engine has not answered the action yet. */
export function sendPhase(
  busy: boolean,
  signed: string | undefined,
  relays: readonly Delivery[] = [],
): SendPhase {
  if (relays.some((r) => r.state === 'ok')) return 'sent';
  if (busy) return signed || relays.length ? 'sending' : 'signing';
  if (relays.some((r) => r.state === 'pending' || r.state === 'timeout')) return 'unconfirmed';
  return relays.length ? 'refused' : 'failed';
}

export const waitKey = (who: Asking | undefined): Key | undefined =>
  who === 'remote' ? 'account.busy.remote' : undefined;

export const extensionWaitKey = (stage: SignerWait): Key =>
  stage === 'finding'
    ? 'signer.finding'
    : stage === 'approval'
      ? 'signer.approve'
      : 'compose.pending';

/** A real text button next to the wait words, not a separate announcement. */
export function signerCancel(
  key: 'compose.cancel' | 'account.cancel',
  cancel: () => void,
): HTMLElement {
  return h('button', { type: 'button', class: 'signer-cancel muted', onclick: cancel }, t(key));
}

/** The one line a send says, in the draft and in the composer's status. */
export function sendWords(
  phase: SendPhase,
  relays: readonly Delivery[] = [],
  error?: Failure,
  wait?: Key,
  attempts = 1,
): string {
  const counts = { ok: relays.filter((r) => r.state === 'ok').length, all: relays.length };
  // Before the signature nothing has left the browser: 'posting', not 'sending' (owner, 2026-11-26).
  if (phase === 'signing') return t(wait ?? 'compose.posting');
  if (phase === 'sending')
    return relays.length ? t('compose.sending', counts) : t('compose.pending');
  if (phase === 'sent') return t('compose.sent', counts);
  if (phase === 'retrying') return t('compose.retrying', { n: attempts });
  if (phase === 'unconfirmed') return t('compose.unconfirmed');
  if (phase === 'refused') return refusedWords(relays);
  return error ? t('compose.failed', { why: failureReason(error) }) : t('compose.retained');
}
/** Which relay refused and in its words, when one said; the composer lists every refusal below this line. */
function refusedWords(relays: readonly Delivery[]): string {
  const by =
    relays.find((r) => r.state === 'failed' && r.message) ??
    relays.find((r) => r.state === 'failed');
  if (!by) return t('compose.refused');
  const relay = by.url.replace(/^wss:\/\//, '').replace(/\/$/, '');
  return by.message
    ? t('compose.refusedBySaid', { relay, said: by.message })
    : t('compose.refusedBy', { relay });
}

export const sendClass = (phase: SendPhase): string =>
  phase === 'refused' || phase === 'failed' ? 'error' : 'muted';

const LINES = 5;
/** Relays that refused (in their words) or did not answer, at most five; relays still answering stay quiet. */
export function relayLines(relays: readonly Delivery[]): HTMLElement[] {
  const shown = [
    ...relays.filter((r) => r.state === 'failed'),
    ...relays.filter((r) => r.state === 'timeout'),
  ];
  const lines = shown
    .slice(0, LINES)
    .map((r) =>
      h(
        'div',
        { class: 'muted', 'data-relay': r.url, 'data-state': r.state },
        `${r.url.replace(/^wss:\/\//, '')}: ${r.state === 'failed' ? r.message || t('compose.refusedNoWords') : t('compose.noAnswer')}`,
      ),
    );
  if (shown.length > LINES)
    lines.push(h('div', { class: 'muted' }, t('compose.more', { n: shown.length - LINES })));
  return lines;
}

/** The composer's summary of its latest send. The retained draft shows the active attempt.
 * `ms`: from Post to this line saying Sent, for the checks. */
export function sendLine(
  relays: readonly Delivery[],
  final: boolean,
  id?: string,
  ms?: number,
  retrying?: number,
  timing?: HTMLElement | null,
): HTMLElement[] {
  const delivery = sendPhase(!final, id, relays);
  const phase = retrying !== undefined && delivery !== 'sent' ? 'retrying' : delivery;
  const ok = relays.filter((r) => r.state === 'ok').length;
  return [
    h(
      'div',
      {
        class: `csend${phase === 'refused' ? ' error' : ''}`,
        'data-phase': phase,
        'data-event': id ?? null,
        'data-ok': String(ok),
        'data-all': String(relays.length),
        'data-ms': phase === 'sent' && ms !== undefined ? String(Math.round(ms)) : null,
      },
      phase === 'refused'
        ? t('compose.refused')
        : sendWords(phase === 'retrying' ? 'unconfirmed' : phase, relays),
      timing,
    ),
    ...relayLines(relays),
  ];
}
