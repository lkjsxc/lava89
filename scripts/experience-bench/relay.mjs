import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { matchesRelayFilter } from '../browser-relay.mjs';
import { cohort } from './fixture.mjs';
import { observeRelay } from './transport-observer.mjs';

const send = (socket, ...args) => socket.send(JSON.stringify(args));
export const isTimeline = (filter) => filter.kinds?.includes(1) && !filter.ids && !filter.authors &&
  !Object.keys(filter).some((key) => key.startsWith('#'));

export async function startRelay(fixture, profile, { acceptPublish = () => false } = {}) {
  const http = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'application/nostr+json', 'Access-Control-Allow-Origin': '*' });
    response.end(JSON.stringify({ name: 'Loopback benchmark relay', supported_nips: [] }));
  });
  const wss = new WebSocketServer({ server: http, maxPayload: 1_000_000 });
  const observer = observeRelay(wss, { acceptPublish });
  const clients = new Map(), timers = new Set();
  const stored = profile.replayMs.map((_, route, all) => cohort(fixture.initial, route, all.length));
  let muted = false, offline = false;
  const later = (ms, work) => {
    const timer = setTimeout(() => { timers.delete(timer); work(); }, ms);
    timers.add(timer);
  };
  function matching(events, filters) {
    const selected = new Map();
    for (const filter of filters) {
      for (const event of events.filter((event) => matchesRelayFilter(event, filter)).slice(0, filter.limit)) {
        selected.set(event.id, event);
      }
    }
    return [...selected.values()].reverse();
  }
  wss.on('connection', (socket, request) => {
    const route = Number(/^\/r\/(\d+)$/.exec(request.url)?.[1]);
    socket.on('error', () => {});
    if (offline || !stored[route]) { socket.terminate(); return; }
    const subscriptions = new Map();
    clients.set(socket, { route, subscriptions });
    socket.on('close', () => clients.delete(socket));
    socket.on('message', (raw) => {
      const [type, id, ...filters] = JSON.parse(String(raw));
      if (type === 'CLOSE') subscriptions.delete(id);
      if (type !== 'REQ') return;
      subscriptions.set(id, filters);
      const current = () => socket.readyState === 1 && subscriptions.get(id) === filters;
      later(profile.replayMs[route], () => {
        if (!current() || muted) return;
        for (const event of matching(stored[route], filters)) send(socket, 'EVENT', id, event);
      });
      later(profile.eoseMs[route], () => { if (current()) send(socket, 'EOSE', id); });
    });
  });
  const listening = once(http, 'listening');
  http.listen(0, '127.0.0.1');
  await listening;
  const url = `ws://127.0.0.1:${http.address().port}`;
  return {
    url, observer,
    relays: stored.map((_, i) => ({ url: `${url}/r/${i}`, read: true, write: false, search: false })),
    coverage: stored.map((events) => events.map(({ id }) => id)),
    eoseRoutes() {
      const requests = new Set(observer.trace.filter(({ t, filters }) =>
        t === 'REQ' && filters.some(isTimeline)).map(({ id, wire }) => `${id}:${wire}`));
      return [...new Set(observer.trace.filter(({ t, direction, id, wire }) =>
        t === 'EOSE' && direction === 'out' && requests.has(`${id}:${wire}`)).map(({ route }) => route))].sort();
    },
    liveRoutes: () => [...new Set([...clients.values()].filter(({ subscriptions }) =>
      [...subscriptions.values()].some((filters) => filters.some((f) => isTimeline(f) && !f.until))
    ).map(({ route }) => route))].sort(),
    mute: (value) => { muted = value; },
    outage(value) { offline = value; observer.outage(value); },
    arrivals(events) {
      for (const bucket of stored) bucket.unshift(...events);
      for (const [socket, { subscriptions }] of clients) for (const [id, filters] of subscriptions)
        for (const event of events.toReversed())
          if (socket.readyState === 1 && !offline && filters.some((f) => matchesRelayFilter(event, f)))
            send(socket, 'EVENT', id, event);
    },
    async close() {
      observer.dispose();
      for (const timer of timers) clearTimeout(timer);
      for (const socket of wss.clients) socket.terminate();
      await new Promise((done) => wss.close(done));
      await new Promise((done) => http.close(done));
    },
  };
}
