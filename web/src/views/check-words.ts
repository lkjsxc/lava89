// One plain sentence for each Check answer: what happened, never a code (docs/design.md#check-tab).
// A browser refusal stays one sentence naming both causes, CORS or the connection: the engine cannot tell them apart.
import type { CheckError, CheckState, NameEvidence, PayEvidence } from '../engine/protocol.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { CheckKind } from './check-input.ts';

export type CheckTone = 'good' | 'warn' | 'plain';
export type CheckVerdict = { readonly text: string; readonly tone: CheckTone };
export type CheckSubject = {
  readonly kind: CheckKind;
  /** The name, address or code as checked. */
  readonly subject: string;
  /** The server a name or address names; empty for posts and keys. */
  readonly domain: string;
  /** Whether this check asked that server over HTTPS. */
  readonly asked: boolean;
};

const plain = (text: string): CheckVerdict => ({ text, tone: 'plain' });
const warn = (text: string): CheckVerdict => ({ text, tone: 'warn' });

export function checkErrorText(reason: CheckError, s: CheckSubject): string {
  const domain = s.domain || s.subject;
  switch (reason.k) {
    case 'invalid':
      return t(`check.err.invalid.${s.kind}` as Key);
    case 'ambiguous':
      return t('check.err.ambiguous');
    case 'unsupported':
      return t('check.err.unsupported');
    case 'too-large':
      return t('check.err.tooLarge');
    case 'busy':
      return t('check.err.busy');
    case 'timeout':
      return s.asked ? t('check.err.timeout', { domain }) : t('check.err.timeout.local');
    case 'fetch-blocked-or-network':
      return t('check.err.blocked', { domain });
    case 'invalid-document':
      return t(
        s.kind === 'lightning' ? 'check.err.document.lightning' : 'check.err.document.name',
        {
          domain,
        },
      );
    case 'mapping-mismatch':
      return t('check.err.mismatch', { domain, name: s.subject });
    case 'http-status':
      return reason.status === 404
        ? t('check.err.http404', { domain })
        : t('check.err.http', { domain, status: reason.status });
    case 'cancelled':
      return t('check.err.cancelled');
    case 'account-unavailable':
      return t('check.err.account');
  }
}

function nameVerdict(b: NameEvidence, s: CheckSubject): CheckVerdict {
  const vars = { name: s.subject, domain: s.domain || s.subject };
  if (b.status.k === 'failure') return warn(checkErrorText(b.status.reason, s));
  if (b.status.k === 'unavailable' || (!b.mapping && b.status.k === 'cached-unaged'))
    return plain(t('check.name.unavailable', vars));
  if (!b.mapping) return warn(t('check.name.none', vars));
  if (b.status.k === 'cached-unaged') return plain(t('check.name.cached', vars));
  if (b.claim === 'matches-current-profile')
    return { text: t('check.name.match', vars), tone: 'good' };
  if (b.claim === 'mismatch') return warn(t('check.name.claimMismatch', vars));
  return plain(t('check.name.claimUnknown', vars));
}

function payVerdict(p: PayEvidence, s: CheckSubject): CheckVerdict {
  const vars = { address: s.subject, domain: s.domain || s.subject };
  if (p.status.k === 'failure') return warn(checkErrorText(p.status.reason, s));
  if (p.status.k === 'unavailable') return plain(t('check.pay.unavailable', vars));
  if (p.pay === 'no') return warn(t('check.pay.no', vars));
  if (p.pay === 'unknown') return plain(t('check.pay.unknown', vars));
  if (p.zap === 'yes') return { text: t('check.pay.both', vars), tone: 'good' };
  return plain(t(p.zap === 'no' ? 'check.pay.only' : 'check.pay.zapUnknown', vars));
}

/** The headline of a finished answer. */
export function checkVerdict(state: CheckState, s: CheckSubject): CheckVerdict {
  const o = state.outcome;
  switch (o.k) {
    case 'pending':
      return plain(
        s.asked ? t('check.asking', { domain: s.domain || s.subject }) : t('check.looking'),
      );
    case 'rejected':
      return warn(checkErrorText(o.reason, s));
    case 'restricted':
      return plain(t('check.restricted'));
    case 'nip05':
      return nameVerdict(o.binding, s);
    case 'lightning':
      return payVerdict(o.pay, s);
    case 'reference': {
      const thing = o.reference.k === 'key' ? 'key' : 'event';
      const a = o.evidence.availability;
      const which = a === 'held' ? 'held' : a === 'not-retained' ? 'missing' : 'gone';
      const text = t(`check.ref.${which}.${thing}` as Key);
      return which === 'gone' ? warn(text) : plain(text);
    }
  }
}

/** A name for an event kind lava89 can check, with its number. */
export function kindText(kind: number): string {
  const label = t(
    kind === 0 || kind === 1 || kind === 30023 ? (`check.k.${kind}` as Key) : 'check.k.other',
  );
  return t('check.v.kind', { label, kind });
}
