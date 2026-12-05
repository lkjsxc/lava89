// Isolate the real Worker and its signed fixtures to one disposable loopback relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';

export async function startDiscussionFixture(repository, relay) {
  const temp = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'nip22-comments-'));
  const http = createServer((_, response) => {
    response.setHeader('Content-Type', 'application/nostr+json');
    response.end(JSON.stringify({ limitation: { max_limit: 200 } }));
  });
  const sockets = new WebSocketServer({ server: http });
  sockets.on('connection', (socket) =>
    relay.route({
      send: (value) => socket.send(value),
      onMessage: (listen) => socket.on('message', listen),
      onClose: (listen) => socket.on('close', listen),
    }),
  );
  let server;
  const close = () => {
    server?.kill();
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    http.close();
    rmSync(temp, { recursive: true, force: true });
  };
  try {
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const url = `ws://127.0.0.1:${http.address().port}/`;
    cpSync(join(repository, 'dist'), temp, { recursive: true });
    const workers = readdirSync(temp).filter((name) =>
      /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
    );
    assert.ok(workers.length > 0, 'real Worker assets are required');
    for (const name of workers) {
      const file = join(temp, name);
      const source = readFileSync(file, 'utf8');
      rmSync(file);
      writeFileSync(
        file,
        `const NativeSocket = self.WebSocket;
        self.WebSocket = class extends NativeSocket {
          constructor(address, protocols) {
            if (new URL(address).href !== ${JSON.stringify(url)}) throw new Error('Non-fixture relay blocked');
            super(address, protocols);
          }
        };\n${source}`,
      );
    }
    server = spawn(
      process.execPath,
      ['scripts/serve.ts', `--dist=${temp}`, '--port=0', `--test-relay=${new URL(url).origin}`],
      { cwd: join(repository, 'web'), stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const base = await Promise.race([
      once(server.stdout, 'data', { signal: AbortSignal.timeout(10_000) }).then(([data]) =>
        String(data).trim(),
      ),
      once(server, 'exit').then(([code]) => {
        throw new Error(`Fixture server exited ${code} before listening`);
      }),
    ]);
    return { base, close, url };
  } catch (error) {
    close();
    throw error;
  }
}
