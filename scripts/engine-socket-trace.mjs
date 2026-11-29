// Loopback-only connection identities. Keep the last 128 lifetimes, no event bodies.
export function traceSockets(server) {
  const records = [];
  let next = 0;
  server.on('connection', (socket, request) => {
    const record = { id: ++next, path: request.url, openedAt: Date.now(), closedAt: null, requests: 0, activeRequests: 0 };
    const subscriptions = new Set(); // The fixture itself caps each connection at 100 requests.
    records.push(record);
    if (records.length > 128) records.shift();
    socket.on('message', raw => {
      const [kind, id] = JSON.parse(String(raw));
      if (kind === 'REQ') { record.requests++; subscriptions.add(id); }
      if (kind === 'CLOSE') subscriptions.delete(id);
      record.activeRequests = subscriptions.size;
    });
    socket.on('close', () => { record.closedAt = Date.now(); record.activeRequests = 0; });
  });
  return {
    snapshot: () => records.map(record => ({ ...record })),
    connected: path => records.filter(record => record.path === path && record.closedAt === null).length,
  };
}

// A cached author's NIP-65 outbox is a different relay even on this loopback server.
// Keep the original socket and its read work; also reject a duplicate that closed before sampling.
export function preservesSocket(before, after, path) {
  const original = before.filter(record => record.path === path && record.closedAt === null);
  const current = after.filter(record => record.path === path && record.closedAt === null);
  const last = before.at(-1)?.id ?? 0;
  return original.length === 1 && current.length === 1 && current[0].id === original[0].id
    && current[0].activeRequests > 0 && !after.some(record => record.path === path && record.id > last);
}
