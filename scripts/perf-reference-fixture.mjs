// Local-only signed fixture: a visible quote target is available only by immutable ID.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { WebSocketServer } from 'ws';
import { fixtureProcess } from './engine-fixture-process.mjs';

export const clock = () => performance.timeOrigin + performance.now();

export async function referenceFixture(dist, busy) {
  const signer = fixtureProcess('engine-fixtures', { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: signer.stdout })[Symbol.asyncIterator]();
  const { note, events: metadata } = JSON.parse((await lines.next()).value);
  let signChain = Promise.resolve();
  const sign = (event) => {
    const result = signChain.then(async () => {
      signer.stdin.write(JSON.stringify(event) + '\n');
      return JSON.parse((await lines.next()).value);
    });
    signChain = result.then(() => {});
    return result;
  };
  const now = Math.floor(Date.now() / 1000);
  const make = (content, created_at, tags = []) => sign({ pubkey: note.pubkey, kind: 1, content, created_at, tags });
  const quote = await make('Perf quoted target', now - 3 * 86400);
  const wrapper = await make('Perf quote wrapper', now, [['q', quote.id]]);
  const history = [wrapper, note, ...metadata];
  if (busy) for (let i = 0; i < 80; i++) history.push(await make('Busy fixture ' + i, now - 60 - i));
  const requests = [], deliveries = new Map(), live = new Map(), timers = new Set();
  let relayOrigin;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://local').pathname;
    const file = resolve(dist, '.' + (path === '/' ? '/index.html' : path));
    try {
      if (!file.startsWith(dist + '/')) return void res.writeHead(404).end();
      const bytes = await readFile(file);
      res.writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ${relayOrigin}; img-src 'self' data: blob:; frame-ancestors 'none'`,
      });
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  const sockets = new WebSocketServer({ server });
  function send(socket, frame) {
    if (socket.readyState === 1) socket.send(JSON.stringify(frame));
  }
  function later(ms, callback) {
    const timer = setTimeout(() => { timers.delete(timer); callback(); }, ms);
    timers.add(timer);
  }
  sockets.on('connection', (socket, req) => {
    if (req.url !== '/fixture') return socket.close();
    const subs = new Map();
    live.set(socket, subs);
    socket.on('close', () => live.delete(socket));
    socket.on('message', (raw) => {
      const [type, value, ...filters] = JSON.parse(String(raw));
      if (type === 'REQ') {
        requests.push({ at: clock(), filters });
        subs.set(value, filters);
        if (filters.some(f => f.ids?.includes(quote.id))) {
          later(30, () => { send(socket, ['EVENT', value, quote]); send(socket, ['EOSE', value]); });
        } else {
          for (const event of history.filter(e => filters.some(f => matches(e, f)))) send(socket, ['EVENT', value, event]);
          send(socket, ['EOSE', value]);
        }
      } else if (type === 'CLOSE') {
        subs.delete(value);
      } else if (type === 'EVENT' && !deliveries.has(value.id)) {
        const receipt = { content: value.content, frame: clock() };
        deliveries.set(value.id, receipt);
        later(15, () => { receipt.ack = clock(); send(socket, ['OK', value.id, true, '']); });
      }
    });
  });
  await new Promise(ready => server.listen(0, '127.0.0.1', ready));
  const origin = 'http://127.0.0.1:' + server.address().port;
  relayOrigin = origin.replace(/^http/, 'ws');
  const relay = relayOrigin + '/fixture';
  history.push(await sign({ pubkey: note.pubkey, kind: 10002, created_at: now, tags: [['r', relay]], content: '' }));
  return {
    origin, relay, pubkey: note.pubkey, quote, wrapper, requests, deliveries, sign,
    cooldown() {
      let closed = 0;
      for (const [socket, subs] of live) for (const [id] of subs) {
        send(socket, ['CLOSED', id, 'rate-limited: fixture read cooldown']);
        closed++;
      }
      return closed;
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets.clients) socket.terminate();
      server.closeAllConnections();
      await new Promise(done => server.close(done));
      signer.stdin.end();
    },
  };
}

function matches(event, filter) {
  return (!filter.kinds || filter.kinds.includes(event.kind))
    && (!filter.authors || filter.authors.includes(event.pubkey)) && (!filter.ids || filter.ids.includes(event.id))
    && (!filter.since || event.created_at >= filter.since) && (!filter.until || event.created_at <= filter.until)
    && Object.entries(filter).filter(([key]) => key.startsWith('#')).every(([key, values]) =>
      event.tags.some(([name, value]) => name === key.slice(1) && values.includes(value)));
}
