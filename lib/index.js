// Public browser transport. Wire protocol, verification and relay scheduling are in Rust.
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
const closedError = () => new Error('lava89lib client is closed');
function call(fn, ...args) {
  try { fn?.(...args); } catch (error) { globalThis.reportError?.(error); }
}
const list = value => Array.isArray(value) ? value : [value];
// Explain common mistakes here. Rust still validates everything.
function checkFilters(filters) {
  for (const filter of list(filters)) {
    if (!filter || typeof filter !== 'object') throw new TypeError('A filter must be an object such as { kinds: [1], limit: 20 }');
    for (const [name, value] of Object.entries(filter)) {
      if (value === undefined) continue;
      if (name === 'ids' || name === 'authors') {
        const wrong = Array.isArray(value) ? value.find(v => !/^[0-9a-f]{64}$/.test(v)) : value;
        if (wrong !== undefined) throw new TypeError(`Filter ${name} must be an array of 64-character lowercase hex strings, not ${JSON.stringify(wrong)}. ` +
          "Convert npub or note identifiers with toPubkey or decode from 'lava89lib/nip19'");
      } else if (name === 'since' || name === 'until') {
        if (value > 1e11) throw new RangeError(`Filter ${name} is in seconds, not milliseconds: use Math.floor(Date.now() / 1000)`);
      } else if (!['kinds', 'limit', 'search'].includes(name) && !/^#[A-Za-z]$/.test(name)) {
        throw new TypeError(`Unknown filter field ${JSON.stringify(name)}. Use ids, authors, kinds, since, until, limit, search or a tag such as "#t"`);
      }
    }
  }
}
function workerFailure(event) {
  // Vite 7 and earlier move this file into .vite/deps without its Worker.
  return new Error(import.meta.url.includes('/.vite/')
    ? "lava89lib Worker failed to load. Add optimizeDeps: { exclude: ['lava89lib'] } to your Vite config and restart Vite"
    : `lava89lib Worker failed${event.message ? ': ' + event.message : ' to load. Check that worker.js is served next to index.js and allowed by your CSP'}`);
}
// Extensions reject with strings, plain objects or nothing. Callers always get an Error.
async function askSigner(run) {
  try { return await run(); } catch (cause) {
    const reason = typeof cause === 'string' ? cause : cause?.message;
    const error = new Error('The signer did not sign: ' + (typeof reason === 'string' && reason || 'no reason given'), { cause });
    throw Object.assign(error, { code: 'signer-failed' });
  }
}
export function createClient({ relays, storage = 'memory', signer, auth, onStorageError, budgets = {} }) {
  const { queryBytes = 32 * 1024 ** 2, maxPending = 64, ...network } = budgets;
  if (!Number.isSafeInteger(queryBytes) || queryBytes < 1 || queryBytes > 64 * 1024 ** 2 ||
      !Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 64) {
    throw new RangeError('Invalid client budgets');
  }
  if (typeof Worker === 'undefined') throw new Error('lava89lib runs in a browser page. Create the client in browser code, not in Node.js or during SSR');
  if (typeof relays === 'string' || typeof relays?.[Symbol.iterator] !== 'function') throw new TypeError("relays must be an array of relay URLs such as ['wss://relay.example']");
  let collected = 0;
  const namespace = storage === 'memory' ? undefined : storage?.namespace;
  if (storage !== 'memory' && (typeof namespace !== 'string' || !namespace.length || namespace.length > 128)) {
    throw new TypeError('Invalid storage namespace');
  }
  if (auth !== undefined && (typeof auth?.pubkey !== 'string' || typeof auth?.signEvent !== 'function')) {
    throw new TypeError('Invalid auth signer');
  }
  let configured = [...relays];
  const loading = new AbortController();
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const ready = deferred(), subscriptions = new Map(), requests = new Map();
  let next = 0, closed = false, started = false, closing, closeTimer, signing;
  const id = () => String(++next);
  const post = value => worker.postMessage(value);
  function finishClose() {
    clearTimeout(closeTimer);
    loading.abort();
    worker.onmessage = worker.onerror = null;
    worker.terminate();
    closing?.resolve();
  }
  function failAll(error) {
    signing?.controller.abort();
    ready.reject(error);
    for (const request of requests.values()) request.reject(error);
    requests.clear();
    for (const sub of subscriptions.values()) {
      clearTimeout(sub.eoseTimer);
      sub.ready.reject(error);
      call(sub.options.onError, error);
    }
    subscriptions.clear();
  }
  function fail(error) {
    if (closed) return;
    closed = true;
    failAll(error);
    finishClose();
  }
  function finishEose(sub, complete) {
    clearTimeout(sub.eoseTimer);
    if (!sub.eose) call(sub.options.onEose, { complete });
    sub.eose = true;
  }
  async function authenticate({ relay, token, event }) {
    const reply = { t: 'auth-reply', relay, token }, controller = new AbortController();
    signing = { relay, token, controller };
    try {
      const signed = await auth.signEvent(event, { signal: controller.signal });
      if (closed) return;
      // Even a canceled call must report settlement to free the Worker slot.
      if (controller.signal.aborted) return post(reply);
      if (signed === null) return post({ t: 'auth-declined', relay, token });
      const { id, sig, pubkey, kind, created_at, tags, content } = signed;
      post({ ...reply, event: { id, sig, pubkey, kind, created_at, tags, content } });
    } catch {
      if (!closed) post(reply);
    } finally { signing = undefined; }
  }
  worker.onmessage = ({ data: m }) => {
    if (m.t === 'closed') { finishClose(); return; }
    if (closed) return;
    const sub = subscriptions.get(m.sub), request = requests.get(m.req);
    switch (m.t) {
      case 'auth': if (auth) void authenticate(m); break;
      case 'auth-cancel':
        if (signing && signing.relay === m.relay && signing.token === m.token) signing.controller.abort();
        break;
      case 'configured':
        configured = m.relays;
        if (m.req === 'init') { started = true; ready.resolve(); }
        else { request?.resolve(); requests.delete(m.req); }
        break;
      case 'subscribed':
        sub?.routes?.(m.relays);
        sub?.ready.resolve();
        if (sub?.eoseTimeout < Infinity) sub.eoseTimer = setTimeout(() => finishEose(sub, false), sub.eoseTimeout);
        break;
      case 'relay-wait': sub?.waiting?.add(m.relay); break;
      case 'relay-resume': sub?.waiting?.delete(m.relay); break;
      case 'relay': sub?.receipt?.(m.result); break;
      case 'event': call(sub?.options.onEvent, m.event); break;
      case 'eose': if (sub) finishEose(sub, true); break;
      case 'publish-relay': request?.report?.(m.result); break;
      case 'published':
        m.result.relays.forEach(result => request?.report?.(result));
        request?.resolve(m.result); requests.delete(m.req); break;
      case 'storage-error': call(onStorageError, new Error(m.message)); break;
      case 'error': {
        const error = new Error(m.message);
        if (m.req === 'init') { fail(error); break; }
        if (sub) {
          subscriptions.delete(m.sub);
          clearTimeout(sub.eoseTimer);
          sub.ready.reject(error);
          call(sub.options.onError, error);
        }
        if (request) { requests.delete(m.req); request.reject(error); }
        break;
      }
      case 'fatal': fail(new Error(m.message)); break;
    }
  };
  worker.onerror = event => fail(workerFailure(event));
  worker.addEventListener('messageerror', () => fail(new Error('lava89lib Worker message failed')), { signal: loading.signal });
  try {
    const config = { t: 'init', budgets: network, relays: configured, storage: namespace, auth: auth?.pubkey };
    // Compile while the module Worker loads. A compiled Module is cloneable;
    // fallback keeps Worker-only loading for CSP/MIME/clone failures.
    const compiled = typeof WebAssembly.compileStreaming === 'function'
      ? WebAssembly.compileStreaming(fetch(
        new URL('./lava89_engine_bg.wasm', import.meta.url), { signal: loading.signal }
      )).catch(() => undefined)
      : Promise.resolve(undefined);
    void compiled.then(module => {
      if (closed) return;
      try { post({ ...config, module }); }
      catch { post(config); }
    }).catch(fail);
  } catch (error) { fail(error); }
  function listen(filters, options, details, eoseTimeout = Infinity) {
    if (closed) throw closedError();
    checkFilters(filters);
    // Bound pending snapshots before the Worker can apply the full route reservation.
    const bytes = network.subscriptionBytes ?? 64 * 1024 ** 2;
    if ((subscriptions.size + 1) * (32768 + (network.dedupBytes ?? 1024 ** 2)) > bytes) throw new Error('subscription-limit');
    const sub = id(), owned = { ready: deferred(), options, eoseTimeout, ...details };
    const snapshot = structuredClone(list(filters));
    subscriptions.set(sub, owned);
    void ready.promise.then(() => {
      if (subscriptions.has(sub)) post({ t: details ? 'query' : 'subscribe', sub, filters: snapshot });
    }).catch(error => {
      if (subscriptions.delete(sub)) { owned.ready.reject(error); call(options.onError, error); }
    });
    return { ready: owned.ready.promise, close() {
      if (!subscriptions.delete(sub)) return;
      clearTimeout(owned.eoseTimer);
      owned.ready.reject(closedError());
      if (started && !closed) post({ t: 'unsubscribe', sub });
    } };
  }
  function subscribe(filters, options) {
    if (typeof options?.onEvent !== 'function') throw new TypeError('subscribe(filters, { onEvent }) needs an onEvent callback');
    const { eoseTimeout = 5000 } = options;
    if (eoseTimeout !== Infinity && !(eoseTimeout >= 0 && eoseTimeout <= 300000)) throw new RangeError('eoseTimeout must be 0 to 300000 ms or Infinity');
    return listen(filters, options, undefined, eoseTimeout);
  }
  function collect(filters, { timeout = 5000, maxEvents = Number.MAX_SAFE_INTEGER } = {}, detailed) {
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) return Promise.reject(new RangeError('Invalid query cap'));
    if (closed) return Promise.reject(closedError());
    if (!Number.isFinite(timeout) || timeout < 0 || timeout > 300000) return Promise.reject(new RangeError('Invalid query timeout'));
    return new Promise((resolve, reject) => {
      let sub, timer, urls, finished = false, held = 0;
      const events = new Map(), answers = new Map(), waiting = new Set();
      const missing = (url, status) => ({
        url, status,
        cause: status === 'truncated' ? 'event-cap' : waiting.has(url) ? 'auth-pending' : 'no-answer',
      });
      const finish = (error, status = 'timeout') => {
        if (finished) return;
        finished = true;
        collected -= held;
        clearTimeout(timer);
        sub?.close();
        if (error) reject(error);
        else if (detailed) resolve({
          events: [...events.values()],
          relays: [...new Set(urls ?? configured)].map(url => answers.get(url) ?? missing(url, status)),
        });
        else resolve([...events.values()]);
      };
      try {
        sub = listen(filters, {
          onEvent(event) {
            if (events.has(event.id)) return;
            // Charge UTF-16 strings, fixed fields, arrays and map entries across active queries.
            let cost = 1024 + 2 * event.content.length;
            for (const tag of event.tags) {
              cost += 64;
              for (const field of tag) cost += 32 + 2 * field.length;
            }
            if (cost > queryBytes - collected) return finish(null, 'truncated');
            collected += cost;
            held += cost;
            events.set(event.id, event);
            if (events.size >= maxEvents) finish(null, 'truncated');
          },
          onEose: () => finish(),
          onError: finish,
        }, detailed ? {
          waiting,
          routes(value) { urls = value; },
          receipt(result) {
            answers.set(result.url, result);
            if (answers.size === urls.length) finish();
          },
        } : undefined);
        timer = setTimeout(() => finish(), timeout);
      } catch (error) { finish(error); }
    });
  }
  function request(t, fields, report) {
    if (closed) return Promise.reject(closedError());
    if (requests.size >= maxPending) return Promise.reject(new Error('request-limit'));
    const req = id(), pending = { ...deferred(), report };
    requests.set(req, pending);
    void ready.promise.then(async () => {
      const payload = await fields();
      if (requests.has(req)) post({ t, req, ...payload });
    }).catch(error => {
      if (requests.delete(req)) pending.reject(error);
    });
    return pending.promise;
  }
  function publish(event, { timeout = 10000, onResult } = {}) {
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 300000) return Promise.reject(new RangeError('Publish timeout must be 1 to 300000 ms'));
    const snapshot = structuredClone(event), told = new Set();
    const report = result => {
      if (!told.has(result.url)) call(onResult, result);
      told.add(result.url);
    };
    return request('publish', async () => {
      if ('id' in snapshot || 'sig' in snapshot) return { event: snapshot, timeout };
      if (!signer) throw new Error('publish() needs a signer for an unsigned event. Pass signer: window.nostr to createClient; if it is undefined, no NIP-07 extension is available on this page');
      const pubkey = await askSigner(() => signer.getPublicKey());
      if (closed) throw closedError();
      if (snapshot.pubkey && snapshot.pubkey !== pubkey) throw new Error('Signer public key mismatch');
      const unsigned = { ...snapshot, pubkey };
      const signed = await askSigner(() => signer.signEvent(structuredClone(unsigned)));
      // Prevent a signer from substituting another event. Rust verifies the signature.
      for (const key of ['pubkey', 'kind', 'created_at', 'tags', 'content']) {
        if (JSON.stringify(signed[key]) !== JSON.stringify(unsigned[key])) throw new Error('Signer changed the event');
      }
      return { event: signed, timeout };
    }, report);
  }
  function setRelays(relays) {
    const snapshot = [...relays];
    return request('relays', () => ({ relays: snapshot }));
  }
  function close() {
    if (closing) return closing.promise;
    closing = deferred();
    if (closed) { closing.resolve(); return closing.promise; }
    closed = true;
    failAll(closedError());
    if (!started) finishClose();
    else {
      closeTimer = setTimeout(finishClose, 3000);
      try { post({ t: 'close' }); } catch { finishClose(); }
    }
    return closing.promise;
  }
  return { ready: ready.promise, subscribe, publish, setRelays, close,
    query: (f, o) => collect(f, o, false), queryDetailed: (f, o) => collect(f, o, true) };
}
