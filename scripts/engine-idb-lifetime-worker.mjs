// Test-only IDB fault injection around the unchanged production Worker exports.
export const lifetimeBoot = () => '(' + lifetimeWorker.toString() + ')()';

async function lifetimeWorker() {
  const queued = [];
  self.onmessage = event => queued.push(event);
  let mode = 'ready', started = 0, completed = 0;
  const requests = []; // One controlled 32-ID read batch, replaced between cases.
  const nativeGet = IDBObjectStore.prototype.get;
  const nativeTimeout = self.setTimeout;
  const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess');
  self.setTimeout = (fn, ms, ...args) =>
    nativeTimeout(fn, mode === 'hold' && ms === 15000 ? 100 : ms, ...args);
  IDBObjectStore.prototype.get = function (key) {
    const request = nativeGet.call(this, key);
    if (this.name !== 'events' || typeof key !== 'string' || !key.startsWith('ab')) return request;
    started++;
    if (requests.length >= 32) throw Error('lifetime fixture read bound exceeded');
    requests.push(request);
    request.addEventListener('success', () => completed++, { once: true });
    request.addEventListener('error', event => { event.preventDefault(); completed++; }, { once: true });
    if (mode === 'failed') this.transaction.abort();
    if (mode === 'hold') {
      let callback = null;
      Object.defineProperty(request, 'onsuccess', {
        configurable: true,
        get: () => callback,
        set(fn) {
          callback = fn;
          success.set.call(request, fn ? () => {} : null);
        },
      });
    }
    return request;
  };
  // Empty local data and public cache reads need no relay or signer.
  self.WebSocket = class { constructor() { throw Error('IDB lifetime fixture forbids sockets'); } };
  const { default: init, start } = await import('./lkjstr_engine.js');
  const wasm = await init();
  const handle = start(), input = self.onmessage;
  const count = () => {
    const table = wasm.__wbindgen_externrefs;
    if (!table) throw Error('WASM external-reference table missing');
    let refs = 0;
    for (let i = 0; i < table.length; i++)
      if (table.get(i) !== undefined && table.get(i) !== null) refs++;
    return {
      mode, started, completed, refs,
      handlers: requests.reduce((n, request) =>
        n + Number(typeof request.onsuccess === 'function') + Number(typeof request.onerror === 'function'), 0),
    };
  };
  self.onmessage = event => {
    const msg = event.data;
    if (msg.t === 'probe.mode') {
      mode = msg.mode;
      started = completed = 0;
      requests.length = 0;
      self.postMessage({ probe: msg.req, ...count() });
    } else if (msg.t === 'probe.sample') {
      self.postMessage({ probe: msg.req, ...count() });
    } else if (msg.t === 'probe.stop') {
      handle.stop();
      self.postMessage({ probe: msg.req, stopped: true });
    } else input(event);
  };
  for (const event of queued) self.onmessage(event);
  self.postMessage({ probe: 'ready' });
}
