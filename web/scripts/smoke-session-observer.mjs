// Browser-only probes. Retain one post's clocks and totals, never messages or keys.
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import bundle from 'playwright-core/lib/utilsBundle';

export function observeSessionRuntime() {
  if (globalThis.sessionProbe) return;
  const page = Boolean(globalThis.document);
  if (page && self !== top) return;
  const timers = new Set();
  let sent = 0;
  let received = 0;
  let wakes = 0;
  let req;
  let clocks = {};
  for (const [make, clear, repeats] of [
    ['setTimeout', 'clearTimeout', false],
    ['setInterval', 'clearInterval', true],
  ]) {
    const native = globalThis[make];
    globalThis[make] = (call, ms, ...args) => {
      if (typeof call !== 'function') return native(call, ms, ...args);
      const id = native(() => {
        if (!repeats) timers.delete(id);
        call(...args);
      }, ms);
      timers.add(id);
      return id;
    };
    const stop = globalThis[clear];
    globalThis[clear] = (id) => {
      timers.delete(id);
      stop(id);
    };
  }
  function record(data, outbound) {
    if (!data || typeof data.t !== 'string') return;
    if (outbound) sent++;
    else received++;
    if (!outbound && data.t === 'heartbeat') wakes++;
    const request = page ? outbound : !outbound;
    if (
      request &&
      data.t === 'act' &&
      data.action.a === 'publish' &&
      data.action.what.k === 'note'
    ) {
      req = data.req;
      clocks.note = Date.now();
    }
    if (data.req !== req || !req) return;
    if (['sign', 'signed', 'publish.signed', 'result'].includes(data.t))
      clocks[data.t] = Date.now();
  }
  if (page) {
    const Native = globalThis.SharedWorker;
    globalThis.SharedWorker = new Proxy(Native, {
      construct(target, args, newTarget) {
        const worker = Reflect.construct(target, args, newTarget);
        const port = worker.port;
        const post = port.postMessage.bind(port);
        port.postMessage = (data, ...rest) => {
          record(data, true);
          return post(data, ...rest);
        };
        port.addEventListener('message', ({ data }) => record(data, false));
        return worker;
      },
    });
    document.addEventListener(
      'click',
      (event) => {
        const button = event.target.closest('.compose button.primary');
        if (button?.textContent.trim() !== 'Post') return;
        clocks = { press: Date.now() };
        const start = clocks.press;
        function paint() {
          const compose = document.querySelector('.compose');
          const phase = compose?.querySelector('.csend')?.dataset.phase;
          if (phase && !compose.querySelector('textarea').value) clocks.feedback ??= Date.now();
          if (phase === 'sent' && clocks.result) clocks.paint = Date.now();
          else if (Date.now() - start < 7000) requestAnimationFrame(paint);
        }
        requestAnimationFrame(paint);
      },
      true,
    );
  } else {
    const port = MessagePort.prototype;
    const post = port.postMessage;
    port.postMessage = function (data, ...rest) {
      record(data, true);
      return post.call(this, data, ...rest);
    };
    const prop = Object.getOwnPropertyDescriptor(port, 'onmessage');
    Object.defineProperty(port, 'onmessage', {
      ...prop,
      set(fn) {
        return prop.set.call(
          this,
          typeof fn !== 'function'
            ? fn
            : function (event) {
                record(event.data, false);
                return fn.call(this, event);
              },
        );
      },
    });
    const WebSocketNative = globalThis.WebSocket;
    globalThis.WebSocket = new Proxy(WebSocketNative, {
      construct(target, args, newTarget) {
        if (!/^ws:\/\/127\.0\.0\.1:\d+\//.test(String(args[0])))
          throw new DOMException(
            'The session fixture permits only loopback relay sockets',
            'SecurityError',
          );
        return Reflect.construct(target, args, newTarget);
      },
    });
  }
  globalThis.sessionProbe = () => ({ sent, received, wakes, timers: timers.size, clocks });
  globalThis.sessionProbeMark = (name) => (clocks[name] = Date.now());
}

export async function attachSessionWorker(profile) {
  let entry;
  for (let attempt = 0; attempt < 50 && !entry; attempt++) {
    entry = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => undefined);
    if (!entry) await delay(100);
  }
  const [port, path] = entry?.trim().split('\n') ?? [];
  if (!path) throw Error('Chrome CDP endpoint unavailable');
  const ws = new bundle.ws(`ws://127.0.0.1:${port}${path}`);
  await once(ws, 'open');
  const pending = new Map();
  let serial = 0;
  let workerSession;
  let failure;
  function send(method, params, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error(`CDP timeout: ${method}`));
      }, 5000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  ws.on('message', async (raw) => {
    const data = JSON.parse(raw);
    const task = pending.get(data.id);
    if (task) {
      pending.delete(data.id);
      clearTimeout(task.timer);
      if (data.error) task.reject(Error(data.error.message));
      else task.resolve(data.result);
    }
    if (data.method !== 'Target.attachedToTarget') return;
    const { sessionId } = data.params;
    try {
      await send('Runtime.enable', {}, sessionId);
      const result = await send(
        'Runtime.evaluate',
        { expression: `(${observeSessionRuntime})()` },
        sessionId,
      );
      if (result.exceptionDetails) throw Error('Worker observation failed');
      workerSession = sessionId;
    } catch (error) {
      failure = error;
    } finally {
      await send('Runtime.runIfWaitingForDebugger', {}, sessionId);
    }
  });
  await send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: [{ type: 'shared_worker', exclude: false }, { exclude: true }],
  });
  return {
    send,
    async sample(collect = true) {
      if (failure) throw failure;
      if (!workerSession) throw Error('Missing shared Worker target');
      if (collect) await send('HeapProfiler.collectGarbage', {}, workerSession);
      const heap = await send('Runtime.getHeapUsage', {}, workerSession);
      const response = await send(
        'Runtime.evaluate',
        { expression: 'sessionProbe()', returnByValue: true },
        workerSession,
      );
      assertObservation(response);
      return { heapBytes: heap.usedSize, ...response.result.value };
    },
    close() {
      for (const task of pending.values()) clearTimeout(task.timer);
      ws.close();
    },
  };
}

function assertObservation(response) {
  if (response.exceptionDetails || !response.result.value)
    throw Error('Worker observation data unavailable');
}
