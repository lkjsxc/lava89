// Consent for NIP-42 relay sign-in. lava89lib calls signEvent for one AUTH at a time.
// Outcomes: a signed event answers the relay, null refuses the relay for this client,
// and a throw is an ordinary failure the relay can retry on a new challenge.
import { h } from './h.js';

const short = key => key.slice(0, 8) + '...' + key.slice(-8);
const aborted = () => new DOMException('Request withdrawn', 'AbortError');

export function createConsent({ card, answers, answersBox, nostr }) {
  // current: the visible card's turn. generation: answers belong to one client.
  let current = 0, generation = 0;
  function answer(relay, text, tone, from = generation) {
    if (from !== generation) return;
    answersBox.hidden = false;
    // Bounded: keep the newest 8 answers.
    answers.prepend(h('li', {}, h('span', { class: 'mono' }, relay), h('span', { class: tone }, text)));
    while (answers.children.length > 8) answers.lastChild.remove();
  }
  function show(...children) {
    card.replaceChildren(...children);
    card.focus({ preventScroll: false });
  }
  function clear(turn) {
    if (turn === current) card.replaceChildren();
  }
  function notice(turn, title, ...lines) {
    if (turn !== current) return;
    show(h('h2', {}, title), ...lines.map(line => h('p', {}, line)),
      h('div', { class: 'row' }, h('button', { onclick: () => clear(turn) }, 'Dismiss')));
  }
  // Resolve with the user's choice, or reject when lava89lib aborts the call.
  function choose(relay, pubkey, signal) {
    return new Promise((resolve, reject) => {
      const pick = choice => () => { signal.removeEventListener('abort', onAbort); resolve(choice); };
      const onAbort = () => reject(aborted());
      signal.addEventListener('abort', onAbort, { once: true });
      show(
        h('h2', {}, 'Sign in to this relay?'),
        h('p', { class: 'mono relay' }, relay),
        h('p', {}, 'The relay wants proof of your key before it answers. Signing sends it your public key ',
          h('code', {}, short(pubkey)), ' and a one-time challenge. Nothing is published.'),
        h('div', { class: 'row' },
          h('button', { class: 'primary', onclick: pick('sign') }, 'Sign in'),
          h('button', { onclick: pick('later') }, 'Not now'),
          h('button', { class: 'danger', onclick: pick('refuse') }, 'Refuse this relay')),
        h('p', { class: 'muted' }, 'Not now: the relay can ask again on a later read. Refuse: this client stops ',
          'asking this relay until you start a new client.'),
      );
    });
  }
  // Wait for the external signer, the Stop waiting button or an abort, whichever comes first.
  // Settling here frees lava89lib's signing slot even if the signer window stays open.
  function waitForSigner(relay, event, signal) {
    const from = generation;
    const request = Promise.resolve().then(() => nostr.signEvent(event));
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        fn(value);
      };
      const ended = why => {
        finish(reject, why === 'abort' ? aborted() : new Error('Stopped waiting'));
        void request.then(
          () => answer(relay, 'Signer answered after the request ended; nothing was sent', 'muted', from),
          () => {});
      };
      const onAbort = () => ended('abort');
      signal.addEventListener('abort', onAbort, { once: true });
      request.then(value => finish(resolve, value), error => finish(reject, error));
      show(
        h('h2', {}, 'Waiting for your signer'),
        h('p', { class: 'mono relay' }, relay),
        h('p', {}, "Approve or reject the request in your signer's window."),
        h('div', { class: 'row' }, h('button', { onclick: () => ended('stop') }, 'Stop waiting')),
        h('p', { class: 'muted' }, "Stop waiting ends the request here. It cannot close your signer's window; ",
          'if the window stays open, reject or close it there.'),
      );
    });
  }
  async function signEvent(event, { signal } = { signal: new AbortController().signal }) {
    const turn = ++current;
    const relay = event.tags.find(tag => tag[0] === 'relay')?.[1] ?? 'unknown relay';
    const from = generation, say = (text, tone) => answer(relay, text, tone, from);
    const withdrawn = signerOpen => {
      say('Withdrawn by lava89lib', 'warn');
      notice(turn, 'Request withdrawn',
        'The relay no longer needs this signature: the read ended, the connection changed or the relay sent ' +
        'a new challenge.',
        ...(signerOpen ? ["Your signer's window may still be open. lava89lib cannot close it. Reject or " +
          'close it there; a late signature is discarded.'] : []));
    };
    if (signal.aborted) throw aborted();
    let choice;
    try { choice = await choose(relay, event.pubkey, signal); }
    catch (error) { withdrawn(false); throw error; }
    if (choice === 'refuse') {
      say('Refused for this client', 'stop');
      clear(turn);
      return null;
    }
    if (choice === 'later') {
      say('Not now', 'muted');
      clear(turn);
      throw new Error('Not now');
    }
    try {
      const signed = await waitForSigner(relay, event, signal);
      say('Signed in', 'ok');
      clear(turn);
      return signed;
    } catch (error) {
      if (error?.name === 'AbortError') withdrawn(true);
      else if (error?.message === 'Stopped waiting') {
        say('Stopped waiting', 'warn');
        notice(turn, 'Stopped waiting', "Your signer's window may still be open. lava89lib cannot close it. " +
          'Reject or close it there; a late signature is discarded.');
      } else {
        say('Signer did not sign', 'stop');
        notice(turn, 'Signer did not sign', 'The signer rejected the request or its window was closed. The relay ' +
          'can ask again on a later read.');
      }
      throw error;
    }
  }
  return {
    signEvent,
    reset() {
      current++;
      generation++;
      card.replaceChildren();
      answers.replaceChildren();
      answersBox.hidden = true;
    },
  };
}
