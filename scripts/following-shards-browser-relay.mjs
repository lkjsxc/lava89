// Signed disposable fixtures and loopback-only NIP-01 request witnesses.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { signFixtureEvent } from './experience-bench/fixture.mjs';
import { matchesRelayFilter } from './browser-relay.mjs';

const roles = ['general-a', 'general-b', 'outbox-a', 'outbox-b', 'refused', 'lagging'];
const limit = 9;
const kinds = [1, 6, 30023];
export const following = (f) =>
  f.authors && f.kinds?.length === kinds.length && kinds.every((k) => f.kinds.includes(k)) &&
  !f.ids && !Object.keys(f).some((key) => key.startsWith('#'));

export async function followingFixture() {
  const info = { supported_nips: [1], limitation: { max_limit: limit, max_filters: 2, max_subscriptions: 4 } };
  const server = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/nostr+json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(info));
  });
  // Give the concurrent NIP-11 response time to reach the Worker before the
  // socket opens. This fixture measures paging at a known cap in both arms.
  const relay = new WebSocketServer({ server,
    verifyClient: (_, accept) => setTimeout(() => accept(true), 120) });
  const timers = new Set();
  const held = [];
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'ws://127.0.0.1:' + server.address().port;
  const urls = roles.map((role) => origin + '/' + role);
  const at = Math.floor(Date.now() / 1000) - 2;
  const make = (seed, kind, tags, content, age) =>
    signFixtureEvent(Buffer.alloc(32, seed), { created_at: at - age, kind, tags, content });
  const context = [];
  const notes = [];
  const authorCount = 12;
  const routeFor = (person) => person < 4 ? 2 : person < 8 ? 3 : person < 10 ? 4 : person === 10 ? 5 : undefined;
  for (let person = 0; person < authorCount; person++) {
    const outbox = routeFor(person);
    const key = person + 2;
    for (let layer = 0; layer < 4; layer++)
      notes.push(make(key, 1, [], `Signed Following note ${person} ${layer}`, layer * authorCount + person));
    if (outbox !== undefined)
      context.push(make(key, 10002, [['r', urls[outbox], 'write']], '', 120));
  }
  context.push(make(1, 0, [], '{"name":"Following fixture reader"}', 120));
  const followList = make(1, 3, notes.filter((_, i) => i % 4 === 0).map((e) => ['p', e.pubkey]), '', 120);
  context.push(followList);
  const personById = new Map(notes.map((e, i) => [e.id, Math.floor(i / 4)]));
  notes.sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id));
  const hole = notes.at(-1);
  const wire = [];
  let exposeHole = false;
  let hold = false;
  let started = Date.now();
  const errors = [];
  let totalSockets = 0;
  let socketId = 0;
  relay.on('connection', (socket, req) => {
    const role = roles.indexOf(req.url.slice(1));
    const connection = ++socketId;
    if (role < 0) {
      errors.push('unrecognized loopback relay');
      return socket.terminate();
    }
    totalSockets++;
    const subs = new Set();
    socket.on('message', (raw) => {
      const [type, id, ...filters] = JSON.parse(String(raw));
      wire.push({ route: roles[role], connection, at: Date.now() - started, dir: 'out', bytes: raw.length,
        frame: [type, id, ...filters] });
      if (type === 'CLOSE') return subs.delete(id);
      if (type !== 'REQ' || wire.length > 12_000) {
        errors.push('unexpected relay frame');
        return socket.terminate();
      }
      subs.add(id);
      if (subs.size > 4 || filters.length > 2 || filters.some((f) => f.limit > limit))
        errors.push('relay-advertised filter or subscription limit exceeded');
      const send = (frame) => {
        if (!subs.has(id) || socket.readyState !== 1) return;
        const text = JSON.stringify(frame);
        wire.push({ route: roles[role], connection, at: Date.now() - started, dir: 'in',
          bytes: Buffer.byteLength(text), type: frame[0], id, event: frame[2]?.id });
        socket.send(text);
      };
      const isFollowing = filters.some(following);
      if (isFollowing && role === 4) {
        send(['CLOSED', id, 'rate-limited: loopback simulation']);
        subs.delete(id);
        return;
      }
      const catalog = [...notes.filter((e) => {
        const person = personById.get(e.id);
        if (e.id === hole.id && !exposeHole) return false;
        if (role === 0 || role === 1) return person >= 8;
        if (role === 2) return person < 4 || person >= 8;
        if (role === 3) return person >= 4;
        return routeFor(person) === role;
      }), ...context];
      const matches = new Map();
      for (const filter of filters)
        for (const event of catalog.filter((e) => matchesRelayFilter(e, filter)).slice(0, filter.limit ?? limit))
          matches.set(event.id, event);
      const reply = () => {
        for (const event of matches.values()) send(['EVENT', id, event]);
        send(['EOSE', id]);
      };
      const schedule = () => {
        const delay = isFollowing ? (role === 5 ? 3_600 : role === 3 ? 100 : 40) : 0;
        const timer = setTimeout(() => { timers.delete(timer); reply(); }, delay);
        timers.add(timer);
      };
      if (isFollowing && hold) held.push(schedule);
      else schedule();
    });
  });
  return {
    origin, urls, notes, context, hole, pubkey: followList.pubkey, errors,
    wire, sockets: () => totalSockets,
    reset() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const socket of relay.clients) socket.terminate();
      wire.length = errors.length = held.length = 0;
      started = Date.now();
      exposeHole = hold = false;
      totalSockets = 0;
    },
    warm() { exposeHole = true; hold = true; },
    release() {
      hold = false;
      for (const schedule of held.splice(0)) schedule();
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of relay.clients) socket.terminate();
      relay.close();
      await new Promise((done) => server.close(done));
    },
  };
}
