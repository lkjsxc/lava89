import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export async function startLoginLayoutRelay() {
  const reads = [],
    writes = [];
  const peers = new Map();
  const sockets = new Set();
  const server = createServer((_, response) => {
    response.setHeader('Content-Type', 'application/nostr+json');
    response.end('{"limitation":{"max_limit":500,"max_subscriptions":64}}');
  });
  const ws = new WebSocketServer({ server });
  ws.on('connection', (socket, request) => {
    const path = request.url;
    sockets.add(socket);
    let active;
    socket.on('close', () => {
      if (active) active.closed = true;
      sockets.delete(socket);
    });
    socket.on('message', (raw) => {
      const [op, id, ...filters] = JSON.parse(String(raw));
      const send = (value) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(value));
      };
      if (op === 'CLOSE' && id === 'lava89-sync') {
        if (active) active.closed = true;
      } else if (op === 'EVENT') {
        if (id.kind === 30078) writes.push({ path });
        send(['OK', id.id, true, 'stored']);
      } else if (op === 'REQ' && id === 'lava89-sync') {
        const delivery = peers.get(path) ?? {};
        const read = { path, tags: filters[0]['#d'], closed: false };
        active = read;
        reads.push(read);
        const deliver = () => {
          for (const event of delivery.events ?? []) {
            if (read.tags.includes(event.tags[0][1])) send(['EVENT', id, event]);
          }
          if (!delivery.noEose) send(['EOSE', id]);
        };
        if (delivery.delay) setTimeout(deliver, delivery.delay);
        else deliver();
      } else if (op === 'REQ') {
        send(['EOSE', id]);
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const relay = 'ws://127.0.0.1:' + server.address().port;
  return {
    relay,
    peers,
    reads,
    writes,
    close() {
      for (const socket of sockets) socket.terminate();
      ws.close();
      server.close();
    },
  };
}
