import WebSocket from 'ws';

export const MAX_BYTES = 64 * 1024;
// Feedback includes kind-30023 articles. A single 124,796-byte EVENT blocked
// three searches even with one result per page. Keep other exchanges at 64 KiB.
const FEEDBACK_BYTES = 128 * 1024;
const TIMEOUT = 8000;
const SUBSCRIPTION = 'lava89-presence';

// Relays may escape every non-ASCII character, so size the envelope as if they did.
const asciiJson = value => JSON.stringify(value).replace(/[\u007f-\uffff]/g,
  char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

// The larger of the EVENT this client sends and the EVENT a relay returns for our subscription, before or after
// signing (an unsigned template is sized with an ID and signature of their fixed length).
export function wireBytes({ id = '0'.repeat(64), pubkey = '0'.repeat(64), created_at, kind, tags, content,
  sig = '0'.repeat(128) }) {
  const event = { id, pubkey, created_at, kind, tags, content, sig };
  return Math.max(Buffer.byteLength(asciiJson(['EVENT', event])),
    Buffer.byteLength(asciiJson(['EVENT', SUBSCRIPTION, event])));
}

export function checkWireSize(event) {
  if (wireBytes(event) > MAX_BYTES) throw new Error('The event would exceed the 64 KiB relay frame limit');
}

function exchange(relay, request, handle, timeout, maxPayload = MAX_BYTES) {
  return new Promise(resolve => {
    let socket;
    let finished = false;
    let frames = 0;
    const timer = setTimeout(() => finish('timeout'), timeout);
    function finish(status) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket?.terminate();
      resolve(status);
    }
    try {
      socket = new WebSocket(relay, { handshakeTimeout: timeout, followRedirects: false,
        maxPayload, maxFragments: 256, maxBufferedChunks: 1024, perMessageDeflate: false });
    } catch {
      finish('connection-error');
      return;
    }
    socket.on('error', error => {
      if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') finish('frame-too-large');
      else if (error.code === 'WS_ERR_TOO_MANY_BUFFERED_PARTS') finish('frame-budget');
      else finish('connection-error');
    });
    socket.on('close', () => finish('connection-closed'));
    // Nothing goes out once the exchange has finished: its socket is torn down before the caller continues.
    socket.on('open', () => finished || socket.send(JSON.stringify(request), error => {
      if (error) finish('send-error');
    }));
    socket.on('message', (bytes, binary) => {
      if (finished) return;
      if (++frames > 100) return finish('frame-budget');
      if (binary) return finish('invalid-frame');
      let frame;
      try {
        frame = JSON.parse(bytes);
      } catch {
        return finish('invalid-frame');
      }
      if (!Array.isArray(frame)) return finish('invalid-frame');
      const status = handle(frame);
      if (status) finish(status);
    });
  });
}

export function readRelay(relay, filter, onEvent, timeout = TIMEOUT) {
  return readSubscription(relay, filter, onEvent, timeout, MAX_BYTES);
}

export function readFeedback(relay, filter, onEvent) {
  return readSubscription(relay, filter, onEvent, TIMEOUT, FEEDBACK_BYTES);
}

async function readSubscription(relay, filter, onEvent, timeout, maxPayload) {
  const sub = SUBSCRIPTION;
  let count = 0;
  const status = await exchange(relay, ['REQ', sub, filter], ([type, target, event]) => {
    if (target !== sub) return;
    if (type === 'CLOSED') return 'query-refused';
    if (type === 'EOSE') return count >= filter.limit ? 'saturated' : 'complete';
    if (type !== 'EVENT') return;
    // A frame past the limit still counts as evidence before the answer is called saturated.
    const over = ++count > filter.limit;
    if (onEvent(event)) return 'exact-event';
    if (over) return 'saturated';
  }, timeout, maxPayload);
  return { relay, status, count };
}

export async function sendRelay(relay, event, timeout = TIMEOUT) {
  // Never truncate: an event that could not be read back exactly is not sent.
  if (wireBytes(event) > MAX_BYTES) return { relay, status: 'too-large' };
  const status = await exchange(relay, ['EVENT', event], ([type, id, accepted]) => {
    if (type === 'OK' && id === event.id) return accepted === true ? 'accepted' : 'refused';
  }, timeout);
  return { relay, status };
}

export async function searchSupport(relay, timeout = 4000) {
  const url = new URL(relay);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  try {
    const response = await fetch(url, { headers: { accept: 'application/nostr+json' },
      redirect: 'error', signal: AbortSignal.timeout(timeout) });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return 'unavailable';
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 32768) return 'unavailable';
      chunks.push(chunk);
    }
    const { supported_nips: nips } = JSON.parse(Buffer.concat(chunks));
    return Array.isArray(nips) && nips.includes(50) ? 'advertised' : 'unadvertised';
  } catch {
    return 'unavailable';
  }
}
