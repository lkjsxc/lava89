import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';

export async function startRelay(
  repo,
  dist,
  { holdAll = false, echo = false, onPublish, onRequest } = {},
) {
  const wireEvents = [];
  const frames = [];
  const held = new Set();
  const relay = fakeRelay({
    request: onRequest,
    publish(socket, event, add) {
      const reply = (ok) => {
        if (ok && echo) add(event);
        else if (ok && !relay.stored.some((seen) => seen.id === event.id)) relay.stored.push(event);
        if (socket.isOpen())
          socket.send(JSON.stringify(['OK', event.id, ok, ok ? '' : 'blocked: fixture refusal']));
      };
      // By default only send OK, so the result must update the read model on its own.
      const target = event.tags.find(([tag]) => tag === 'e')?.[1];
      const frame = frames.find((v) => v.event.id === event.id);
      if (frame) frame.replies.push(reply);
      else frames.push({ event, at: Date.now(), replies: [reply], target });
      if (onPublish) onPublish({ event, reply, drop: () => socket.drop() });
      else if (!holdAll && !held.has(target)) reply(true);
      return true;
    },
  });
  const http = createServer((_req, response) => {
    response.setHeader('Content-Type', 'application/nostr+json');
    response.end(JSON.stringify({ limitation: { max_limit: 200 } }));
  });
  let unavailable = false;
  const serverSockets = new WebSocketServer({
    server: http,
    verifyClient: (_info, reply) => reply(!unavailable, 503),
  });
  serverSockets.on('connection', (socket) =>
    relay.route({
      send: (value) => socket.send(value),
      isOpen: () => socket.readyState === 1,
      drop: () => socket.terminate(),
      onMessage: (listen) =>
        socket.on('message', (value) => {
          const message = JSON.parse(String(value));
          if (message[0] === 'EVENT') wireEvents.push(message[1]);
          listen(value);
        }),
      onClose: (listen) => socket.on('close', listen),
    }),
  );
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  const scratch = await mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'react-'));
  let server;
  try {
    await cp(dist, scratch, { recursive: true });
    for (const file of await readdir(scratch)) {
      if (!/^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(file)) continue;
      const path = join(scratch, file);
      const source = await readFile(path, 'utf8');
      await chmod(path, 0o600);
      await writeFile(
        path,
        `const RelaySocket = self.WebSocket;
self.WebSocket = class extends RelaySocket {
  constructor(url, protocols) {
    if (new URL(url).origin !== ${JSON.stringify(relayUrl)}) throw new Error('Fixture permits only its loopback relay');
    super(url, protocols);
  }
};
${source}`,
      );
    }
    server = spawn(
      process.execPath,
      ['web/scripts/serve.ts', `--dist=${scratch}`, '--port=0', `--test-relay=${relayUrl}`],
      {
        cwd: repo,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    const base = await Promise.race([
      once(server.stdout, 'data').then(([data]) => String(data).trim()),
      once(server, 'exit').then(([code]) => {
        throw new Error(`Fixture server exited with ${code}`);
      }),
    ]);
    function setUnavailable(value) {
      unavailable = value;
      if (unavailable) for (const socket of serverSockets.clients) socket.terminate();
    }
    return { base, relayUrl, wireEvents, frames, held, add: relay.add, setUnavailable, close };
  } catch (error) {
    await close();
    throw error;
  }
  async function close() {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
    for (const socket of serverSockets.clients) socket.terminate();
    serverSockets.close();
    await new Promise((done) => http.close(done));
    await rm(scratch, { recursive: true, force: true });
  }
}

async function attribute(button, name, value) {
  const selector = value === null ? `:not([${name}])` : `[${name}="${value}"]`;
  await button.and(button.page().locator(selector)).waitFor();
}

export const expect = {
  pressed: (button, on) => attribute(button, 'aria-pressed', String(on)),
  busy: (button, on) => attribute(button, 'aria-busy', on ? 'true' : null),
  async chipCount(row, count, emoji) {
    const all = row.locator('.rchip[aria-pressed="true"]');
    const chip = emoji ? all.filter({ hasText: emoji }) : all;
    await chip.first().waitFor();
    assert.match(
      await chip.first().locator('span').last().textContent(),
      new RegExp(`^${count}\\+?$`),
    );
  },
  async find(probe, timeout = 8000, description = 'a fixture publication') {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const result = await probe();
      if (result) return result;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error(`Timed out waiting for ${description}`);
  },
};

export function committedEvents(page, events) {
  return page.evaluate(
    (events) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open('lkjstr-wasm');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction('events');
          const reads = events.map(({ id }) => tx.objectStore('events').get(id));
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            try {
              resolve(
                reads.every((read, i) => {
                  if (!read.result) return false;
                  const event = JSON.parse(read.result.raw);
                  return (Array.isArray(event) ? event[7] : event.sig) === events[i].sig;
                }),
              );
            } catch (error) {
              reject(error);
            }
          };
        };
      }),
    events.map(({ id, sig }) => ({ id, sig })),
  );
}

export async function openContext(
  browser,
  { width, theme, base, relayUrl, locale = 'en-US', userAgent },
) {
  const phone = width === 390;
  const ctx = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    hasTouch: phone,
    isMobile: phone,
    colorScheme: theme,
    locale,
    userAgent,
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === base || url.host === new URL(relayUrl).host
      ? route.continue()
      : route.abort();
  });
  return ctx;
}

export async function configureAccount(
  ctx,
  { pubkey, relayUrl, tabs = ['global', 'napplets'], layout, dedicated = true },
  sign,
) {
  await ctx.addInitScript(
    ({ relayUrl, pubkey, layout, dedicated }) => {
      if (dedicated) Object.defineProperty(window, 'SharedWorker', { value: undefined });
      for (const key of ['', pubkey])
        localStorage.setItem(
          `lkjstr:relays:${key}`,
          JSON.stringify([{ url: relayUrl, read: true, write: true, search: true }]),
        );
      for (const profile of ['guest', 'main'])
        localStorage.setItem(`lkjstr:layout:${profile}`, JSON.stringify(layout));
      localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
      window.nostr = {
        getPublicKey: async () => pubkey,
        signEvent: (value) => window.signFixture(value),
      };
    },
    {
      relayUrl,
      pubkey,
      layout: layout ?? { type: 'pane', id: 'g', tabs, active: 'global' },
      dedicated,
    },
  );
  await ctx.exposeFunction('signFixture', sign);
}
