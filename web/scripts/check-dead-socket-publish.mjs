// Probe (owner Post 199412): time a post and a reaction step by step on the real engine, with loopback relays that can
// add latency, go silent on open sockets (a dropped NAT mapping), refuse, or be cut, and with a page left open or frozen.
// Usage: TMPDIR=<short> node web/scripts/check-dead-socket-publish.mjs [case,...]  (dist from LKJSTR_SMOKE_DIST or dist)
// With no case it is a check: a reaction and a post pressed into silently dead sockets must reach the relays on the new
// sockets within 15 s, each relay storing the reaction once (before the fix the reaction failed after 60 s), and a post
// onto sockets dead for 20 s within 4.5 s (6.2 s before the send-time probe).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { seedLayouts } from './smoke-seed.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'));
function join(...parts) {
  return parts.join('/');
}
const selected = process.argv[2]?.split(',');
const checking = !selected;
const limit = checking ? 20_000 : 90_000;
const results = [];
const pub = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = pub(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

// ---- relays: one HTTP server, one path per relay, knobs per relay ----
const log = [];
const mark = (relay, type, extra = '') => log.push({ at: Date.now(), relay, type, extra });
const relays = new Map();
const byPath = new Map();
function relayState(name) {
  const fake = fakeRelay({
    publish(socket, event, add) {
      const s = byPath.get(name);
      mark(name, 'event-in', `k${event.kind}`);
      const respond = () => {
        add(event);
        socket.send(JSON.stringify(['OK', event.id, true, '']));
        mark(name, 'ok-out', `k${event.kind}`);
      };
      if (s.okDelay) setTimeout(respond, s.okDelay);
      else respond();
      return true;
    },
  });
  return { name, fake, latency: 0, okDelay: 0, refuse: false, hang: false, sockets: new Set() };
}
const http = createServer((_q, res) => {
  res.writeHead(200, {
    'Content-Type': 'application/nostr+json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const wss = new WebSocketServer({ noServer: true });
const held = new Set();
http.on('upgrade', (req, socket, head) => {
  const s = byPath.get(req.url.slice(1));
  if (!s) return socket.destroy();
  mark(s.name, 'connect');
  if (s.refuse) {
    mark(s.name, 'refused');
    return socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
  }
  if (s.hang) {
    held.add(socket);
    socket.on('close', () => held.delete(socket));
    return socket.resume();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = { ws, muted: false };
    s.sockets.add(conn);
    mark(s.name, 'open');
    const later = (fn) => (s.latency ? setTimeout(fn, s.latency) : fn());
    s.fake.route({
      send: (text) => {
        if (conn.muted) return;
        later(() => !conn.muted && ws.readyState === 1 && ws.send(text));
      },
      isOpen: () => ws.readyState === 1,
      drop: () => ws.terminate(),
      onMessage: (fn) =>
        ws.on('message', (raw) => {
          if (conn.muted) return;
          const msg = JSON.parse(String(raw));
          if (msg[0] === 'EVENT') mark(s.name, 'event-wire', `k${msg[1].kind}`);
          if (msg[0] === 'REQ') mark(s.name, 'req', msg[1]);
          later(() => !conn.muted && fn(raw));
        }),
      onClose: (fn) =>
        ws.on('close', () => {
          s.sockets.delete(conn);
          mark(s.name, 'close');
          fn();
        }),
    });
  });
});
http.listen(0, '127.0.0.1');
await once(http, 'listening');
const relayBase = `ws://127.0.0.1:${http.address().port}`;
const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', `--dist=${dist}`, '--port=0', `--test-relay=${relayBase}`],
  { cwd: repo, stdio: ['ignore', 'pipe', 'inherit'] },
);
const base = await Promise.race([
  once(server.stdout, 'data').then(([d]) => String(d).trim()),
  once(server, 'exit').then(([c]) => {
    throw new Error(`serve exited ${c}`);
  }),
]);

// ---- page instrumentation ----
function instrument() {
  window.probe = { acts: [], offline: [] };
  const acts = new Map();
  const now = () => Date.now();
  function observePort(port) {
    const post = port.postMessage.bind(port);
    port.postMessage = (message, ...rest) => {
      if (message?.t === 'act' || message?.t === 'action.window') {
        const a = message.action?.a ?? message.op;
        const entry = { req: message.req, a, k: message.action?.what?.k, dispatch: now() };
        acts.set(message.req, entry);
        window.probe.acts.push(entry);
      }
      return post(message, ...rest);
    };
    port.addEventListener('message', ({ data }) => {
      const entry = data?.req && acts.get(data.req);
      if (!entry) return;
      if (data.t === 'sign') entry.signRequest ??= now();
      if (data.t === 'publish.signed') entry.signed ??= now();
      if (data.t === 'delivery')
        entry.delivery = [...(entry.delivery ?? []), [now(), JSON.stringify(data.deliveries)]];
      if (data.t === 'result') {
        entry.result ??= now();
        entry.ok = data.ok;
        entry.error = data.error?.code;
      }
    });
  }
  for (const type of ['SharedWorker', 'Worker']) {
    const Native = window[type];
    if (!Native) continue;
    window[type] = class extends Native {
      constructor(...args) {
        super(...args);
        if (String(args[0]).includes('engine')) observePort(this.port ?? this);
      }
    };
  }
  let last;
  setInterval(() => {
    const label = document.querySelector('.offline-label');
    const shown = label && !label.hidden ? label.textContent : '';
    if (shown !== last) window.probe.offline.push([now(), shown]);
    last = shown;
  }, 100);
}

const cases = {
  fresh: async () => {},
  early: async (ctl) => ctl.note('pressed as soon as the note shows'),
  'slow-reads': async (ctl) => {
    // Reads never finish (no EOSE) on both relays: do publishes wait behind them?
    for (const s of relays.values()) s.fake.setReading?.(false);
    ctl.note('reads held');
  },
  'thin-link': async (ctl) => {
    for (const s of relays.values()) s.latency = 700;
    ctl.note('700 ms each way on both relays');
  },
  'one-silent': async (ctl) => {
    for (const c of relays.get('a').sockets) c.muted = true;
    ctl.note('relay a open socket silent');
  },
  'all-silent': async (ctl) => {
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note('every open socket silent; new connections work');
  },
  'all-silent-post': async (ctl) => {
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note('every open socket silent; new connections work; post pressed first');
  },
  'thin-silent-post': async (ctl) => {
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note('700 ms each way since load; every open socket silent; post pressed first');
  },
  'die-at-press-post': async (ctl) => {
    // Sockets die in the same second as the press: the post is the first frame onto them.
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note('every open socket silent from the press on; post pressed in the same second');
  },
  'quiet-silent-post': async (ctl) => {
    // The owner's case: sockets died a while ago and nothing has been sent on them since.
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note('every open socket silent for 20 s before the press; post pressed first');
    await wait(20_000);
  },
  'thin-quiet-silent-post': async (ctl) => {
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    ctl.note(
      '700 ms each way; every open socket silent for 20 s before the press; post pressed first',
    );
    await wait(20_000);
  },
  'all-silent-hang': async (ctl) => {
    for (const s of relays.values()) {
      for (const c of s.sockets) c.muted = true;
      s.hang = true;
    }
    ctl.note('every open socket silent; new connections hang for 20 s');
    setTimeout(() => {
      for (const s of relays.values()) s.hang = false;
      for (const sock of held) sock.destroy();
      mark('-', 'network back');
    }, 20_000);
  },
  gone: async (ctl) => {
    // No relay can be reached and none comes back: the post must fail soon, with words that say so.
    for (const s of relays.values()) {
      s.refuse = true;
      for (const c of s.sockets) c.ws.terminate();
    }
    ctl.note('relays cut and refusing from here on');
  },
  'cut-and-back': async (ctl) => {
    for (const s of relays.values()) {
      s.refuse = true;
      for (const c of s.sockets) c.ws.terminate();
    }
    ctl.note('relays cut and refusing for 15 s');
    setTimeout(() => {
      for (const s of relays.values()) s.refuse = false;
      mark('-', 'network back');
    }, 15_000);
  },
  freeze: async (ctl) => {
    const cdp = await ctl.page.context().newCDPSession(ctl.page);
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    ctl.note('page frozen 60 s; sockets go silent meanwhile');
    await wait(5_000);
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    await wait(55_000);
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    ctl.note('page resumed');
  },
  'idle-3m': async (ctl) => {
    ctl.note('page left open 3 min');
    await wait(180_000);
  },
  'idle-3m-silent': async (ctl) => {
    ctl.note('page left open 3 min; at 100 s every open socket goes silent (idle proxy drop)');
    await wait(100_000);
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    await wait(80_000);
  },
  'idle-cycle': async (ctl) => {
    // Press in the first reconnect window that a quiet page opens on its own.
    const from = Date.now();
    ctl.note('page left open until a relay socket closes by itself (max 6 min)');
    while (Date.now() - from < 360_000) {
      if (
        log.some(
          (m) =>
            m.at > from &&
            m.type === 'close' &&
            [...relays.values()].some((s) => s.name === m.relay),
        )
      )
        break;
      await wait(20);
    }
    ctl.note('first close seen; pressing now');
  },
  'idle-5m': async (ctl) => {
    ctl.note('page left open 5 min');
    await wait(300_000);
  },
  'idle-5m-silent': async (ctl) => {
    ctl.note('page left open 5 min; at 1 min every open socket goes silent');
    await wait(60_000);
    for (const s of relays.values()) for (const c of s.sockets) c.muted = true;
    await wait(240_000);
  },
};

async function run(browser, name) {
  // Cases address relays as a and b; each case has its own paths.
  relays.clear();
  byPath.clear();
  for (const n of ['a', 'b']) {
    const state = relayState(`${name}-${n}`);
    relays.set(n, state);
    byPath.set(state.name, state);
  }
  const unique = [...relays.values()];
  if (name.startsWith('thin-')) for (const s of unique) s.latency = 700;
  const urls = unique.map((s) => `${relayBase}/${s.name}`);
  const author = schnorr.utils.randomSecretKey();
  const key = schnorr.utils.randomSecretKey();
  const pubkey = pub(key);
  const at = Math.floor(Date.now() / 1000) - 60;
  const note = sign(author, { kind: 1, created_at: at, tags: [], content: `Probe note ${name}` });
  for (const s of unique) {
    s.fake.add(
      sign(author, { kind: 0, created_at: at, tags: [], content: '{"name":"Probe Author"}' }),
    );
    s.fake.add(note);
    s.fake.add(
      sign(key, { kind: 10002, created_at: at, tags: urls.map((u) => ['r', u]), content: '' }),
    );
  }
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
  );
  await seedLayouts(ctx);
  await ctx.addInitScript(
    ({ urls, pubkey }) => {
      const list = JSON.stringify(
        urls.map((url) => ({ url, read: true, write: true, search: true })),
      );
      for (const k of ['', pubkey]) localStorage.setItem(`lkjstr:relays:${k}`, list);
      window.nostr = { getPublicKey: async () => pubkey, signEvent: (e) => window.probeSign(e) };
    },
    { urls, pubkey },
  );
  await ctx.addInitScript(instrument);
  await ctx.exposeFunction('probeSign', (e) => sign(key, e));
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  const notes = [];
  const ctl = { page, note: (text) => notes.push([Date.now(), text]) };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.acct:not(.out)').waitFor();
    const row = page.locator(`.view[data-kind="global"] .note[data-note="${note.id}"]`).first();
    await row.waitFor();
    if (name !== 'early') await wait(3000); // let the start-up reads settle
    const start = Date.now();
    await cases[name](ctl);
    const ready = Date.now();
    let postFirst;
    if (name.endsWith('-post')) postFirst = await doPost();
    // Reaction
    const heart = row.locator('.a-heart');
    const reactPress = Date.now();
    await heart.click();
    const reactBusyEnd = await page
      .waitForFunction(
        (sel) => {
          const b = document.querySelector(sel);
          return b && b.getAttribute('aria-pressed') === 'true' && !b.hasAttribute('aria-busy')
            ? Date.now()
            : 0;
        },
        `.view[data-kind="global"] .note[data-note="${note.id}"] .a-heart`,
        { timeout: limit, polling: 50 },
      )
      .then((h) => h.jsonValue())
      .catch(() => null);
    const [postPress, sent] = postFirst ?? (await doPost());
    async function doPost() {
      const view = page.locator('.view[data-kind="compose"]:visible');
      const text = `Probe post ${name} ${Date.now()}`;
      await view.locator('textarea').fill(text);
      const postPress = Date.now();
      await view.getByRole('button', { name: 'Post', exact: true }).click();
      const sent = await page
        .waitForFunction(
          () => {
            const phase = document.querySelector('.view[data-kind="compose"] .csend')?.dataset
              .phase;
            return phase === 'sent' || phase === 'failed' ? { at: Date.now(), phase } : 0;
          },
          null,
          { timeout: limit, polling: 50 },
        )
        .then((h) => h.jsonValue())
        .catch(() => null);
      return [postPress, sent];
    }
    const view = page.locator('.view[data-kind="compose"]:visible');
    await wait(2000);
    const probe = await page.evaluate(() => window.probe);
    const origin = Math.min(reactPress, postPress);
    const rel = (v) => (v == null ? null : v - origin);
    const out = {
      case: name,
      notes: notes.map(([t, s]) => `${t - start}ms ${s}`),
      setupMs: ready - start,
      reaction: {
        uiDone: reactBusyEnd ? reactBusyEnd - reactPress : `not within ${limit / 1000} s`,
      },
      post: {
        uiSent: sent?.phase === 'sent' ? sent.at - postPress : `not within ${limit / 1000} s`,
        uiFailed: sent?.phase === 'failed' ? sent.at - postPress : null,
        message: await view
          .locator('.csend')
          .innerText()
          .catch(() => null),
        phase: await view
          .locator('.csend')
          .getAttribute('data-phase')
          .catch(() => null),
      },
      acts: probe.acts.map((a) => ({
        a: a.a,
        k: a.k,
        dispatch: rel(a.dispatch),
        signRequest: rel(a.signRequest),
        signed: rel(a.signed),
        result: rel(a.result),
        ok: a.ok,
        error: a.error,
      })),
      wire: log
        .filter(
          (m) => m.at >= origin - 200 && unique.some((s) => s.name === m.relay || m.relay === '-'),
        )
        .filter((m) => m.type !== 'req')
        .map((m) => `${m.at - origin} ${m.relay.replace(`${name}-`, '')} ${m.type} ${m.extra}`),
      reqsAfterPress: log.filter(
        (m) => m.at >= reactPress && m.type === 'req' && unique.some((s) => s.name === m.relay),
      ).length,
      offline: probe.offline.map(([t, s]) => `${t - start} '${s}'`),
      postPressAt: postPress - origin,
      reactPressAt: reactPress - origin,
      lifecycle: log
        .filter(
          (m) =>
            m.at >= start &&
            ['open', 'close', 'connect', 'refused'].includes(m.type) &&
            unique.some((s) => s.name === m.relay),
        )
        .map((m) => `${m.at - start} ${m.relay.replace(`${name}-`, '')} ${m.type}`),
      reqsDuringCase: log.filter(
        (m) =>
          m.at >= start &&
          m.at < reactPress &&
          m.type === 'req' &&
          unique.some((s) => s.name === m.relay),
      ).length,
      caseMs: reactPress - start,
      errors,
    };
    out.stored = Object.fromEntries(
      unique.map((s) => [
        s.name.replace(`${name}-`, ''),
        s.fake.stored.filter((e) => e.pubkey === pubkey).map((e) => e.kind),
      ]),
    );
    results.push(out);
    console.log(JSON.stringify(out, null, 1));
  } finally {
    await ctx.close();
  }
}

const browser = await chromium.launch({
  executablePath:
    process.env.LAVA89_CHROME ??
    `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
  args: ['--no-sandbox', '--disable-background-networking'],
});
try {
  const names = checking
    ? ['all-silent', 'all-silent-post', 'quiet-silent-post', 'die-at-press-post']
    : selected;
  for (const name of names) {
    try {
      await run(browser, name);
    } catch (e) {
      if (checking) throw e;
      console.log(JSON.stringify({ case: name, failure: String(e).split('\n')[0] }));
    }
  }
  for (const out of checking ? results : []) {
    assert.equal(
      typeof out.reaction.uiDone,
      'number',
      `${out.case}: reaction ${out.reaction.uiDone}`,
    );
    assert.ok(out.reaction.uiDone < 15_000, `${out.case}: reaction took ${out.reaction.uiDone} ms`);
    assert.equal(typeof out.post.uiSent, 'number', `${out.case}: post ${out.post.uiSent}`);
    assert.ok(out.post.uiSent < 15_000, `${out.case}: post took ${out.post.uiSent} ms`);
    // A write onto a long-quiet dead socket probes it at once (6.2 s before, waiting for the write to stall first).
    // The same holds for sockets that die in the same second as the press (6.2 s on v0.4.154).
    if (out.case === 'quiet-silent-post' || out.case === 'die-at-press-post')
      assert.ok(out.post.uiSent < 4_500, `${out.case}: post took ${out.post.uiSent} ms`);
    for (const [relay, kinds] of Object.entries(out.stored)) {
      assert.ok(
        kinds.includes(7) && kinds.includes(1),
        `${out.case}: relay ${relay} stored ${kinds}`,
      );
      // One reaction EVENT reaches each relay: the new socket carries it once, silence does not repeat it.
      const arrivals = out.wire.filter((w) => w.endsWith(` ${relay} event-in k7`)).length;
      assert.equal(
        arrivals,
        1,
        `${out.case}: relay ${relay} received the reaction ${arrivals} times`,
      );
    }
    assert.deepEqual(out.errors, []);
    console.log(`ok ${out.case} reaction ${out.reaction.uiDone} ms, post ${out.post.uiSent} ms`);
  }
} finally {
  await browser.close();
  server.kill();
  for (const s of held) s.destroy();
  wss.close();
  http.close();
}
