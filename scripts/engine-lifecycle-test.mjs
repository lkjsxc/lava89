// The page's Worker watch: a busy Worker that still talks is kept; a silent port is replaced.
import assert from 'node:assert/strict';
import { test } from 'node:test';

let now = 0;
let timers = [];
const at = (ms) => {
  const end = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > end) break;
    now = next.at;
    if (next.every) next.at += next.every;
    else timers.shift();
    next.fn();
  }
  now = end;
};
globalThis.performance = { now: () => now };
globalThis.Date = class extends Date {
  static now() {
    return now;
  }
};
let id = 0;
globalThis.setTimeout = (fn, ms) => (timers.push({ id: ++id, at: now + ms, fn }), id);
globalThis.setInterval = (fn, ms) => (timers.push({ id: ++id, at: now + ms, fn, every: ms }), id);
globalThis.clearTimeout = globalThis.clearInterval = (t) => {
  timers = timers.filter((x) => x.id !== t);
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
};
globalThis.addEventListener = globalThis.removeEventListener = () => {};
const { watchLifecycle } = await import('../engine/transport-lifecycle.js');

function watch() {
  const sent = [];
  let replaced = 0;
  const life = watchLifecycle(
    (msg) => sent.push(msg),
    () => replaced++,
    () => {},
  );
  const probe = () => sent.findLast((m) => m.probe)?.probe;
  return { life, sent, probe, replaced: () => replaced };
}

test('a busy Worker that keeps sending is not replaced while a press waits for its reply', () => {
  const w = watch();
  w.life.probe();
  for (let i = 0; i < 12; i++) {
    at(400);
    w.life.answered(undefined); // A row update or delivery from the same port.
  }
  assert.equal(w.replaced(), 0);
  assert.equal(w.life.answered(w.probe()), true);
  at(10_000);
  assert.equal(w.replaced(), 0);
  w.life.close();
});

test('a quiet Worker that answers within the silence bound is kept', () => {
  const w = watch();
  at(30_000);
  w.life.probe();
  at(4_000);
  assert.equal(w.replaced(), 0);
  assert.equal(w.life.answered(w.probe()), true);
  w.life.close();
});

test('a port silent for the whole bound is replaced once', () => {
  const w = watch();
  w.life.probe();
  at(6_100);
  assert.equal(w.replaced(), 0);
  at(2_000);
  assert.equal(w.replaced(), 1);
  at(5_000);
  assert.equal(w.replaced(), 1);
  w.life.close();
});

test('a press right after a message from the port goes without a probe; a quiet port is probed first', () => {
  const w = watch();
  at(30_000);
  w.life.answered(undefined);
  at(200);
  assert.equal(w.life.recent(), true);
  at(400);
  assert.equal(w.life.recent(), false);
  w.life.answered(undefined);
  w.life.probe();
  assert.equal(w.life.recent(), false); // An earlier press still waits on its probe; later ones queue behind it.
  assert.equal(w.life.answered(w.probe()), true);
  assert.equal(w.life.recent(), true);
  w.life.close();
});
