// Loopback NIP-46 fixture. Keys and decrypted RPC payloads stay in Rust.
import { fixtureProcess } from './engine-fixture-process.mjs';
import { createInterface } from 'node:readline';
export async function fakeBunker(fixtureSeed) {
  const child = fixtureProcess('engine-bunker', {
    stdio: ['pipe', 'pipe', 'pipe'],
  }, fixtureSeed ? ['--fixture-key-stdin'] : []);
  if (fixtureSeed) child.stdin.write(`${fixtureSeed}\n`);
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const { pubkey } = JSON.parse((await lines.next()).value);
  const pairing = new Map(); // one connect subscription per fixture socket
  const sockets = new Set(); // bounded by this test's outstanding RPCs
  const calls = [];
  let online = true, refused = false, holding = false, waiting = 0, chain = Promise.resolve();
  const route = (socket, requireSecret = false) => {
    sockets.add(socket);
    socket.on('close', () => { sockets.delete(socket); pairing.delete(socket); });
    if (!online) { socket.close(); return; }
    let sub;
    socket.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg[0] === 'REQ') {
        sub = msg[1];
        if (sub === 'connect') pairing.set(socket, msg[2]['#p'][0]);
      }
      if (msg[0] === 'EVENT' && holding) { waiting++; return; }
      if (msg[0] === 'EVENT') chain = chain.then(async () => {
        child.stdin.write(`${JSON.stringify({ event: msg[1], require_secret: requireSecret, refuse_sign: refused })}\n`);
        const reply = JSON.parse((await lines.next()).value);
        calls.push({ method: reply.method, authorized: reply.authorized, client: msg[1].pubkey });
        if (online && socket.readyState === 1)
          socket.send(JSON.stringify(['EVENT', sub, reply.event]));
      });
    });
  };
  return {
    pubkey, route, calls,
    listening: client => [...pairing.values()].includes(client),
    async pair(uri, valid = true) {
      const url = new URL(uri), client = url.hostname;
      let event;
      chain = chain.then(async () => {
        child.stdin.write(JSON.stringify({ pairing: {
          client, result: valid ? url.searchParams.get('secret') : 'wrong', at: Math.floor(Date.now()/1000)
        } })+'\n');
        event = JSON.parse((await lines.next()).value);
      });
      await chain;
      for (const [socket, key] of pairing)
        if (key === client && socket.readyState === 1) socket.send(JSON.stringify(['EVENT','connect',event]));
    },
    async fixture(kind,tags,created_at) {
      let result;
      chain=chain.then(async()=>{
        child.stdin.write(`${JSON.stringify({fixture:{pubkey,kind,tags,created_at,content:''}})}\n`);
        result=JSON.parse((await lines.next()).value);
      });
      await chain;return result;
    },
    down() { online = false; for (const socket of sockets) socket.close(); },
    up() { online = true; },
    refuse(value) { refused = value; },
    hold(value) { holding = value; waiting = 0; },
    waiting: () => waiting,
    connections: () => sockets.size,
    async close() { for (const socket of sockets) socket.close(); await chain; child.stdin.end(); },
  };
}
