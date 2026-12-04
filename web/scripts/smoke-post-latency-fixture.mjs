// Loopback-only relay and signer paths for the post latency check.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import bundle from 'playwright-core/lib/utilsBundle';
import { fakeBunker } from '../../scripts/browser-bunker.mjs';
import { fakeRelay, recentFixtureNote } from '../../scripts/browser-relay.mjs';
import { fixtureProcess } from '../../scripts/engine-fixture-process.mjs';

export async function postFixture(dist, relayInfo) {
  const child = fixtureProcess('engine-fixtures', { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  const { note } = await next();
  let queue = Promise.resolve();
  function sign(event) {
    const task = queue.then(async () => {
      child.stdin.write(`${JSON.stringify(event)}\n`);
      return next();
    });
    queue = task.then(() => undefined);
    return task;
  }
  const seed = await recentFixtureNote(note, sign);
  const bunker = await fakeBunker();
  const routes = new Map();
  const relayServer = createServer(
    relayInfo
      ? (_req, res) => {
          res.writeHead(200, {
            'Content-Type': 'application/nostr+json',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(JSON.stringify(relayInfo));
        }
      : undefined,
  );
  const wss = new bundle.wsServer({ noServer: true });
  const held = new Set();
  const timers = new Set();
  function delay(ms, callback) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      callback();
    }, ms);
    timers.add(timer);
  }
  relayServer.on('upgrade', (req, socket, head) => {
    const route = routes.get(req.url);
    if (!route) return socket.destroy();
    if (Date.now() < route.unavailableUntil) {
      route.refusedUpgrade();
      return socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    }
    const upgrade = () => {
      held.delete(socket);
      if (!socket.destroyed) wss.handleUpgrade(req, socket, head, route.connect);
    };
    if (route.mode === 'cold' || route.mode === 'slow-connect') {
      held.add(socket);
      socket.on('end', () => socket.destroy());
      socket.on('close', () => {
        held.delete(socket);
        route.onClose?.();
      });
      socket.resume();
      if (route.mode === 'slow-connect') delay(2200, upgrade);
    } else upgrade();
  });
  await new Promise((resolve) => relayServer.listen(0, '127.0.0.1', resolve));
  const relay = `ws://127.0.0.1:${relayServer.address().port}`;

  function caseRoutes(
    name,
    writes,
    signers,
    post,
    {
      request,
      wire,
      response,
      socketOpened,
      allowFrame,
      eose = true,
      seedWriters = false,
      lateMs,
    } = {},
  ) {
    const marks = [];
    const mark = (type, route) => marks.push({ type, route, at: Date.now() });
    const reader = fakeRelay({ request, eose });
    reader.add(seed);
    const readerUrl = `${relay}/${name}/reader`;
    let connectionId = 0;
    const forward = (socket, fake, route, id = ++connectionId) => {
      socketOpened?.(route, socket, id);
      fake.route({
        send: (text) => {
          if (socket.readyState !== 1 || allowFrame?.(id) === false) return;
          response?.(route, JSON.parse(text), id);
          socket.send(text);
        },
        onMessage: (fn) =>
          socket.on('message', (raw) => {
            wire?.(route, JSON.parse(raw), id);
            if (allowFrame?.(id) !== false) fn(raw);
          }),
        disconnect: () => socket.close(),
        onClose: (fn) =>
          socket.on('close', () => {
            wire?.(route, ['DISCONNECT'], id);
            fn();
          }),
      });
    };
    routes.set(new URL(readerUrl).pathname, {
      mode: relayInfo ? 'slow-connect' : undefined,
      connect: (socket) => forward(socket, reader, 'reader'),
    });
    const matches = typeof post === 'function' ? post : (content) => content === post;
    const writeUrls = writes.map((mode) => {
      const path = `/${name}/write-${mode}`;
      const fake = fakeRelay({
        requireAuth: mode === 'auth',
        eose,
        request: mode === 'silent' && seedWriters ? () => true : undefined,
        publish(socket, event, add) {
          if (event.kind !== 1 || !matches(event.content)) return true;
          if (mode === 'silent') return true;
          const reason =
            mode === 'rate'
              ? 'rate-limited: fixture'
              : mode === 'blocked'
                ? 'blocked: payment'
                : '';
          const respond = () => {
            if (!reason) add(event);
            socket.send(JSON.stringify(['OK', event.id, !reason, reason]));
            mark(reason ? 'reject' : 'ok', mode);
          };
          if (mode === 'late') delay(lateMs ?? (writes.length === 1 ? 9000 : 2100), respond);
          else if (writes.length > 2 && ['fast', 'auth'].includes(mode)) delay(500, respond);
          else respond();
          return true;
        },
      });
      if (seedWriters && mode !== 'silent') fake.add(seed);
      routes.set(path, {
        mode,
        refusedUpgrade: () => mark('503', mode),
        connect(socket) {
          mark('open', mode);
          socket.fixturePath = path;
          const id = ++connectionId;
          socket.on('message', (raw) => {
            const [type, event] = JSON.parse(raw);
            if (type === 'EVENT' && event.kind === 1 && matches(event.content)) {
              mark('write', mode);
              if (mode === 'close') {
                wire?.(mode, [type, event], id);
                socket.terminate();
              }
            }
            if (type === 'AUTH') mark('auth', mode);
          });
          if (mode !== 'close') forward(socket, fake, mode, id);
        },
      });
      return relay + path;
    });

    let posting = false;
    const signerUrls = signers.map((mode) => {
      const path = `/${name}/sign-${mode}`;
      const route = {
        onClose: () => mark('sign-connect-closed', mode),
        connect(socket) {
          if (!posting) return bunker.route(socket);
          const send = socket.send.bind(socket);
          function respond(raw) {
            if (socket.readyState === 1) send(raw);
          }
          if (mode === 'reject' || mode === 'auth' || mode === 'closed') {
            socket.on('message', (raw) => {
              const [kind, arg] = JSON.parse(raw);
              if (kind === 'REQ') {
                // An unrelated CLOSED frame must not retire this route.
                respond(JSON.stringify(['CLOSED', 'unrelated', 'error: fixture']));
                if (mode === 'closed') respond(JSON.stringify(['CLOSED', arg, 'blocked: fixture']));
              }
              if (kind === 'EVENT') {
                mark('sign-request', mode);
                if (mode === 'reject' || mode === 'auth') {
                  if (mode === 'auth') respond(JSON.stringify(['AUTH', 'fixture challenge']));
                  const reason = mode === 'auth' ? 'auth-required: fixture' : 'blocked: fixture';
                  respond(JSON.stringify(['OK', arg.id, false, reason]));
                }
              }
            });
            return;
          }
          socket.on('message', (raw) => {
            const [kind, event] = JSON.parse(raw);
            if (kind === 'REQ' && seedWriters && eose) respond(JSON.stringify(['EOSE', event]));
            if (kind === 'EVENT') {
              mark('sign-request', mode);
              // An unrelated negative ACK must not prevent the exact encrypted response.
              respond(JSON.stringify(['OK', '0'.repeat(64), false, 'blocked: fixture']));
              respond(JSON.stringify(['OK', event.id, true, '']));
            }
          });
          socket.send = (raw) => {
            const reply = () => {
              if (socket.readyState !== 1) return;
              mark('sign-reply', mode);
              respond(raw);
            };
            if (mode === 'slow') delay(12_000, reply);
            else reply();
          };
          bunker.route(socket);
        },
      };
      routes.set(path, route);
      return { url: relay + path, mode, route };
    });
    return {
      marks,
      reader,
      readerUrl,
      writeUrls,
      bunkerUrl:
        'bunker://' +
        bunker.pubkey +
        '?' +
        new URLSearchParams(signerUrls.map(({ url }) => ['relay', url])).toString(),
      begin() {
        posting = true;
        for (const { mode, route } of signerUrls) if (mode === 'cold') route.mode = 'cold';
      },
      interruptWrite(ms) {
        const until = Date.now() + ms;
        for (const url of writeUrls) routes.get(new URL(url).pathname).unavailableUntil = until;
        for (const socket of wss.clients) {
          if (writeUrls.includes(relay + socket.fixturePath)) socket.terminate();
        }
        return until;
      },
    };
  }

  const server = spawn(
    process.execPath,
    [
      'web/scripts/serve.ts',
      `--dist=${dist}`,
      '--port=0',
      `--test-relay=${relay}`,
      ...(relayInfo ? ['--test-relay-info'] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    once(server, 'exit').then(([code]) => {
      throw new Error(`serve exited ${code}`);
    }),
  ]);
  return {
    base,
    relay,
    caseRoutes,
    sign,
    pubkey: seed.pubkey,
    async close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of held) socket.destroy();
      for (const socket of wss.clients) socket.terminate();
      server.kill();
      child.stdin.end();
      await bunker.close();
      await new Promise((resolve) => relayServer.close(resolve));
      wss.close();
    },
  };
}
