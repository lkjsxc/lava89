// Plain ESM example. Serve the installed package root and open example/index.html.
import { createClient } from '../index.js';
import { createConsent } from './consent.js';
import { renderLedger } from './ledger.js';
import { h } from './h.js';

const $ = id => document.getElementById(id);
const status = $('status'), readButton = $('read'), authBox = $('auth');
const consent = createConsent({
  card: $('consent'), answers: $('answers'), answersBox: $('answers-box'), nostr: globalThis.nostr,
});
let client, clientAuth, reading = false;

const relayList = () => [...new Set($('relays').value.split(/\s+/).filter(Boolean))];

async function reset(message) {
  const old = client;
  client = undefined;
  consent.reset();
  for (const id of ['ledger-box', 'notes-box']) $(id).hidden = true;
  status.textContent = message;
  await old?.close();
}

async function open(relays) {
  const wantAuth = authBox.checked;
  if (client && clientAuth === wantAuth) {
    await client.setRelays(relays);
    return client;
  }
  if (client) await reset('Sign-in setting changed: started a new client.');
  let auth;
  if (wantAuth) {
    if (!globalThis.nostr) {
      status.textContent = 'No NIP-07 signer found in this browser. Relays that require sign-in will say so.';
    } else {
      status.textContent = 'Asking your signer for your public key...';
      auth = { pubkey: await globalThis.nostr.getPublicKey(), signEvent: consent.signEvent };
    }
  }
  client = createClient({ relays, ...(auth ? { auth } : {}) });
  clientAuth = wantAuth;
  return client;
}

readButton.onclick = async () => {
  const relays = relayList();
  if (!relays.length) { status.textContent = 'Add at least one relay URL.'; return; }
  if (reading) return;
  reading = true;
  readButton.disabled = true;
  let active;
  try {
    active = await open(relays);
    status.textContent = 'Reading for up to 30 seconds...';
    $('ledger-title').textContent = 'Relay ledger: previous read';
    const { events, relays: results } = await active.queryDetailed({ kinds: [1], limit: 10 }, { timeout: 30000 });
    renderLedger($('ledger'), results);
    $('ledger-title').textContent = 'Relay ledger';
    $('ledger-box').hidden = false;
    const recent = events.sort((a, b) => b.created_at - a.created_at).slice(0, 10);
    $('notes').replaceChildren(...recent.map(event => h('li', {}, event.content)));
    $('notes-title').textContent = events.length > recent.length
      ? 'Newest ' + recent.length + ' of ' + events.length + ' verified notes' : 'Verified notes';
    $('notes-box').hidden = !events.length;
    status.textContent = 'Read finished. Read again to repeat it with the same client.';
  } catch (error) {
    // New client closes the old one; its rejected read is expected.
    if (active && active !== client) return;
    status.textContent = 'Read failed: ' + (error?.message ?? String(error));
  } finally {
    reading = false;
    readButton.disabled = false;
  }
};

$('fresh').onclick = () => reset('New client: earlier refusals are forgotten.');
