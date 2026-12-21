// Plain-language view of queryDetailed relay results: one row per normalized relay.
import { h } from './h.js';

const MEANING = {
  'eose': ['ok', 'Complete', 'The relay sent all stored matches for this read.'],
  'truncated/page-full': ['partial', 'Partial', 'The relay filled its page; more events may exist.'],
  'truncated/event-cap': ['partial', 'Partial', "This client's event limit was reached before the relay finished."],
  'disconnected/connection-lost': ['warn', 'Disconnected', 'The connection dropped before the relay finished.'],
  'disconnected/reconfigured': ['warn', 'Disconnected', 'The relay list changed during the read.'],
  'timeout/no-answer': ['warn', 'No answer', 'The relay did not finish in time. This is not proof that nothing matches.'],
  'timeout/auth-pending': ['warn', 'Waiting for you', 'The read ended while a sign-in request was still open.'],
  'closed/auth-required': ['stop', 'Sign-in needed',
    'The relay requires sign-in. Sign-in is off, or this client has reached its refusal limit and stopped asking.'],
  'closed/auth-declined': ['stop', 'Refused by you',
    'You refused this relay. This client will not ask again; New client starts over.'],
  'closed/auth-failed': ['stop', 'Sign-in failed',
    'No valid signature: Not now, Stop waiting, or the signer said no. The relay can ask again on a later read.'],
  'closed/auth-timeout': ['stop', 'Sign-in timed out', 'No signature or relay answer arrived within 60 seconds.'],
  'closed/auth-rejected': ['stop', 'Sign-in rejected', 'The relay did not accept the signature.'],
  'closed/refused': ['stop', 'Closed by relay', 'The relay ended the read for another reason.'],
};

export function describe({ status, cause }) {
  const code = cause ? status + '/' + cause : status;
  const [tone, label, text] = MEANING[code] ?? ['warn', status, 'Unrecognized result from this library version.'];
  return { code, tone, label, text };
}

export function renderLedger(list, relays) {
  list.replaceChildren(...relays.map(result => {
    const { code, tone, label, text } = describe(result);
    return h('li', {},
      h('div', { class: 'head' },
        h('span', { class: 'tag ' + tone }, label),
        h('span', { class: 'mono' }, result.url)),
      h('p', {}, text),
      // Relay text is untrusted: shown as text, labeled, never used for decisions.
      ...(result.reason ? [h('p', { class: 'says' }, 'Relay says: ', result.reason)] : []),
      h('p', { class: 'muted mono' }, code.replace('/', ' / ')));
  }));
}
