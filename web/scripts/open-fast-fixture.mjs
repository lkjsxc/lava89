// Local signed public events, no production relays.
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { schnorr } from '../../node_modules/@noble/curves/secp256k1.js';
import { WebSocketServer } from '../../node_modules/ws/wrapper.mjs';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';

const now = Math.floor(Date.now() / 1000) - 100;
export function sign(seed, { created_at, kind, tags, content }) {
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey,
    created_at,
    kind,
    tags,
    content,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret)).toString('hex'),
  };
}
const make = (seed, kind, content, tags = [], offset = 0) =>
  sign(seed, { created_at: now + offset, kind, tags, content });
const pub = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
const answer = (parent) => [
  ['e', parent.id, '', 'reply'],
  ['p', parent.pubkey],
];
export const reader = pub(2);
export const actor = pub(3);
export const ancestor = make(4, 1, 'Late ancestor of focus');
export const parent = make(4, 1, 'Late direct parent', answer(ancestor), 1);
export const focus = make(2, 1, 'Cached feed focus', answer(parent), 2);
export const reposted = make(4, 1, 'Cached repost focus', [], 3);
export const reacted = make(2, 1, 'Cached reaction focus', [], 4);
export const quoted = make(4, 1, 'Cached quote focus', [], 5);
export const quote = make(3, 1, 'Quoting the cached event', [['q', quoted.id]], 6);
export const repost = make(
  3,
  6,
  JSON.stringify(reposted),
  [
    ['e', reposted.id],
    ['p', reposted.pubkey],
  ],
  7,
);
export const reaction = make(
  3,
  7,
  '+',
  [
    ['e', reacted.id],
    ['p', reacted.pubkey],
    ['k', '1'],
  ],
  8,
);
export const notification = make(3, 1, 'Cached notification focus', answer(reacted), 9);
export const reply = make(4, 1, 'Late reply to focus', answer(focus), 10);
export const uncached = make(4, 1, 'Uncached deep link focus', [], 11);
const follows = make(2, 3, '', [
  ['p', actor],
  ['p', pub(4)],
]);
const profiles = [2, 3, 4].map((seed) =>
  make(seed, 0, JSON.stringify({ name: 'Fixture ' + seed })),
);
const initial = [
  focus,
  reposted,
  reacted,
  quoted,
  quote,
  repost,
  reaction,
  notification,
  follows,
  ...profiles,
];
const late = [ancestor, parent, reply, uncached];

export async function fixture(holdContext = false) {
  let mode = 'normal';
  let opened = false;
  const requests = [];
  const pending = new Set();
  const sockets = new Set();
  const held = new Set();
  const server = createServer((_, res) =>
    res.end(JSON.stringify({ limitation: { max_limit: 200 } })),
  );
  const wss = new WebSocketServer({ server });
  wss.on('connection', (socket) => {
    sockets.add(socket);
    const subs = new Set();
    socket.on('close', () => sockets.delete(socket));
    socket.on('message', (raw) => {
      const [type, id, ...filters] = JSON.parse(String(raw));
      if (type === 'CLOSE') return subs.delete(id);
      if (type !== 'REQ') return;
      requests.push({ mode, opened, filters, at: Date.now() });
      subs.add(id);
      const sent = new Set();
      const send = () => {
        if (!subs.has(id) || socket.readyState !== 1) return;
        // The withheld events are available only on an exact ID/reply filter after the press.
        const catalog = opened
          ? [
              ...initial,
              ...late.filter((e) =>
                filters.some(
                  (f) => f.ids?.includes(e.id) || (e === reply && f['#e']?.includes(focus.id)),
                ),
              ),
            ]
          : initial;
        const events = new Map();
        for (const f of filters)
          for (const e of catalog.filter((e) => matchesActFilter(e, f)).slice(0, f.limit ?? 200))
            events.set(e.id, e);
        for (const e of events.values())
          if (!sent.has(e.id)) {
            sent.add(e.id);
            socket.send(JSON.stringify(['EVENT', id, e]));
          }
        if (
          holdContext &&
          !opened &&
          filters.some(
            (f) =>
              f.ids?.includes(parent.id) ||
              f.ids?.includes(ancestor.id) ||
              f['#e']?.includes(focus.id),
          )
        ) {
          held.add(send);
          return;
        }
        socket.send(JSON.stringify(['EOSE', id]));
      };
      if (mode === 'dead') return;
      if (mode === 'slow') {
        const timer = setTimeout(() => {
          pending.delete(timer);
          send();
        }, 2000);
        pending.add(timer);
      } else send();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'ws://127.0.0.1:' + server.address().port,
    requests,
    mode(next, reveal = true) {
      mode = next;
      opened = reveal;
      if (holdContext && reveal && next !== 'dead') {
        const timer = setTimeout(
          () => {
            pending.delete(timer);
            for (const send of held) send();
            held.clear();
          },
          next === 'slow' ? 2000 : 0,
        );
        pending.add(timer);
      }
    },
    close() {
      for (const timer of pending) clearTimeout(timer);
      for (const socket of sockets) socket.terminate();
      wss.close();
      server.close();
    },
  };
}
