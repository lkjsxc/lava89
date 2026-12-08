// Disposable NIP-01 fixture. Never connects to public relays.
import { WebSocketServer } from 'ws';
import { schnorr } from '@noble/curves/secp256k1.js';
import { createHash } from 'node:crypto';
export function actor() {
  const key = schnorr.keygen();
  const pubkey = Buffer.from(key.publicKey).toString('hex');
  const sign = event => {
    const payload = { ...event, pubkey };
    const id = createHash('sha256').update(JSON.stringify([0, pubkey, payload.created_at, payload.kind, payload.tags, payload.content])).digest('hex');
    return { ...payload, id, sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key.secretKey)).toString('hex') };
  };
  return { pubkey, sign };
}
const match = (e, f) => (!f.ids || f.ids.includes(e.id)) &&
  (!f.authors || f.authors.includes(e.pubkey)) &&
  (!f.kinds || f.kinds.includes(e.kind)) &&
  (f.since === undefined || e.created_at >= f.since) &&
  (f.until === undefined || e.created_at <= f.until) &&
  Object.entries(f).filter(([key]) => key.startsWith('#')).every(([k, v]) =>
    e.tags.some(t => t[0] === k.slice(1) && v.includes(t[1])));
export async function relay(initial, accept = true) {
  const rows = [...initial], subscriptions = new Map(), published = [];
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const send = (ws, frame) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame)); };
  const add = event => {
    rows.push(event);
    for (const [ws, subs] of subscriptions) for (const [id, filters] of subs) {
      if (filters.some(f => match(event, f))) send(ws, ['EVENT', id, event]);
    }
  };
  server.on('connection', ws => {
    const subs = new Map();
    subscriptions.set(ws, subs);
    ws.on('close', () => subscriptions.delete(ws));
    ws.on('message', raw => {
      const [type, id, ...filters] = JSON.parse(raw.toString());
      if (type === 'REQ') {
        subs.set(id, filters);
        for (const f of filters) {
          if (f.search === 'silent') continue;
          for (const e of rows.filter(e => match(e, f)).slice(0, f.limit ?? 200)) send(ws, ['EVENT', id, e]);
        }
        if (!filters.some(f => f.search === 'silent')) send(ws, ['EOSE', id]);
      } else if (type === 'CLOSE') subs.delete(id);
      else if (type === 'EVENT') {
        published.push(id);
        if (accept) add(id);
        send(ws, ['OK', id.id, accept, accept ? 'stored' : 'blocked: fixture']);
      }
    });
  });
  const disconnect = () => {
    for (const ws of server.clients) ws.terminate();
  };
  return {
    url: 'ws://127.0.0.1:' + server.address().port + '/',
    add, published, disconnect,
    connections: () => subscriptions.size,
    activeReads: () => [...subscriptions.values()].reduce((total, subs) => total + subs.size, 0),
    close: async () => {
      disconnect();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
