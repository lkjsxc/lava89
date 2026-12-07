// Gecko routes async WebDriver touch actions through its pan/zoom controller.
import { once } from 'node:events';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';

export async function availablePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

export async function openGeckoTouch(port, url) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/session`, { handshakeTimeout: 5000 });
  await once(socket, 'open');
  let serial = 0;
  async function call(method, params) {
    const id = ++serial;
    socket.send(JSON.stringify({ id, method, params }));
    for (;;) {
      const [bytes] = await once(socket, 'message', { signal: AbortSignal.timeout(10000) });
      const reply = JSON.parse(bytes);
      if (reply.id !== id) continue;
      if (reply.type === 'error') throw Error(method + ': ' + reply.message);
      return reply.result;
    }
  }
  try {
    await call('session.new', { capabilities: {} });
    const { contexts } = await call('browsingContext.getTree', { maxDepth: 0 });
    const tab = contexts.find(c => c.url === url);
    if (!tab) throw Error('Firefox input target missing');
    // Starting BiDi can invalidate Playwright's isolated utility realm. Read the existing
    // probe and scrollport through BiDi until that session closes.
    const evaluate = async (fn, expression) => {
      const result = await call('script.evaluate', {
        expression: `JSON.stringify((${fn})(${expression}) ?? null)`,
        target: { context: tab.context }, awaitPromise: false,
      });
      if (result.type === 'exception') throw Error(result.exceptionDetails.text);
      return JSON.parse(result.result.value);
    };
    return {
      page(fn, arg) { return evaluate(fn, JSON.stringify(arg) ?? 'undefined'); },
      view(fn) {
        return evaluate(fn, `[...document.querySelectorAll('.view[data-kind="global"]')].find(e => e.clientHeight)`);
      },
      async fling(x, y, height) {
        const actions = [];
        for (let i = 0; i < 3; i++) {
          actions.push({ type: 'pointerMove', x, y }, { type: 'pointerDown', button: 0 });
          for (let step = 1; step <= 7; step++) {
            actions.push({ type: 'pointerMove', x, y: Math.round(y - step * height / 14), duration: 12 });
          }
          actions.push({ type: 'pointerUp', button: 0 }, { type: 'pause', duration: 300 });
        }
        await call('input.performActions', { context: tab.context,
          actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions }] });
        return { flings: 3, input: 'WebDriver BiDi async touch' };
      },
      async close() {
        try { await call('session.end', {}); } finally { socket.close(); }
      },
    };
  } catch (error) {
    socket.close();
    throw error;
  }
}
