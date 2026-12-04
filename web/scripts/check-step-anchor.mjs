// Signed loopback notes, production frontend and Worker, real input in fresh browser contexts.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';

const shots = process.env.STEP_ANCHOR_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const now = Math.floor(Date.now() / 1000) - 60;
const signed = (kind, content, at, seed) => {
  const secret = Buffer.alloc(32, seed); // disposable fixture only
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const tags = [];
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, at, kind, tags, content]))
    .digest('hex');
  return {
    pubkey,
    created_at: at,
    kind,
    tags,
    content,
    id,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret)).toString('hex'),
  };
};
const notes = Array.from({ length: 74 }, (_, i) =>
  signed(
    1,
    i % 2 === 0
      ? `Post ${i + 1} — long\n` +
          Array.from({ length: 47 }, (_, n) => `Line ${n + 1}. A quiet morning by the river.`).join(
            '\n',
          )
      : `Post ${i + 1} — short. A quiet morning by the river.`,
    now - i * 660,
    i + 1,
  ),
);
const relay = createServer();
const ws = new WebSocketServer({ server: relay });
const fake = fakeRelay();
for (const [i, event] of notes.entries()) {
  fake.add(signed(0, JSON.stringify({ name: `Reader ${i + 1}` }), now, i + 1));
  fake.add(event);
}
ws.on('connection', (socket) =>
  fake.route({
    send: (data) => {
      if (socket.readyState === 1) socket.send(data);
    },
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
    disconnect: () => socket.close(),
  }),
);
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  `--test-relay=${relayUrl}`,
]);
const [data] = await once(server.stdout, 'data');
const base = String(data).trim();

const measure = (view) =>
  view.evaluate((el) => {
    const top = el.getBoundingClientRect().top + el.clientTop;
    const rows = [...el.querySelectorAll('.list > .note')];
    const selected = rows.find((node) => node.classList.contains('sel'));
    const rect = selected?.getBoundingClientRect();
    const offset = rect ? rect.top - top : undefined;
    const max = el.scrollHeight - el.clientHeight;
    const anchor = el.clientHeight / 4;
    return {
      keys: rows.map((row) => row.dataset.key),
      selected: selected?.dataset.key,
      firstVisible: rows.find((row) => row.getBoundingClientRect().bottom > top + 1)?.dataset.key,
      height: rect?.height,
      offset,
      anchor,
      top,
      scroll: el.scrollTop,
      max,
      viewport: el.clientHeight,
      tail: el.querySelector('.ftail')?.offsetHeight,
    };
  });
function anchored(m, label) {
  assert.ok(m.selected, `${label}: missing selected row`);
  const desiredScroll = m.scroll + m.offset - m.anchor;
  const expected = m.offset + m.scroll - Math.max(0, Math.min(m.max, desiredScroll));
  assert.ok(
    Math.abs(m.offset - expected) <= 2,
    `${label}: ${JSON.stringify({
      selected: m.selected,
      offset: m.offset,
      expected,
      anchor: m.anchor,
      scroll: m.scroll,
      max: m.max,
    })}`,
  );
}
async function frame(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}
async function run(browser, name, width) {
  const theme = width === 390 ? 'dark' : 'light';
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    locale: 'en-US',
    colorScheme: theme,
    serviceWorkers: 'block',
  });
  const errors = [];
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    await context.addInitScript(
      ({ relayUrl, theme, width, tail }) => {
        const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        const pane = (id, tab) => ({ type: 'pane', id, tabs: [tab], active: tab });
        const layout =
          width === 1440
            ? {
                type: 'split',
                id: 'root',
                dir: 'row',
                sizes: [0.5, 0.5],
                children: [pane('left', 'global'), pane('right', 'global~right')],
              }
            : pane('left', 'global');
        put('migration', 'owner-audit-1');
        put('layout:guest', layout);
        put('settings', { foldLines: 0, theme, language: 'en' });
        put('relays:', [{ url: relayUrl, read: true, write: false, search: true }]);
        // Delay the real paging command, not its data: the short 60th row must clamp first.
        for (const type of ['SharedWorker', 'Worker']) {
          const Native = window[type];
          if (!Native) continue;
          window[type] = class extends Native {
            constructor(...args) {
              super(...args);
              const port = this.port ?? this;
              const post = port.postMessage.bind(port);
              port.postMessage = (msg, ...rest) => {
                if (msg.t === 'window' && msg.retainAbove && msg.anchor?.key === tail)
                  setTimeout(() => post(msg, ...rest), 1000);
                else post(msg, ...rest);
              };
            }
          };
        }
      },
      { relayUrl, theme, width, tail: notes[59].id },
    );
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(20000);
    await page.goto(base);
    const view = page.locator('.pane[data-pane="left"] .view[data-kind="global"]:visible');
    const other = page.locator('.pane[data-pane="right"] .view[data-kind="global"]:visible');
    await view.locator('.list > .note').nth(10).waitFor();
    await page.waitForTimeout(550);
    if (width === 1440) {
      await other.locator('.list > .note').nth(10).waitFor();
      await other.evaluate((el) => {
        el.scrollTop = 1200;
      });
      await page.waitForTimeout(250);
    }
    const sibling = width === 1440 ? await measure(other) : undefined;
    await page.locator('.pane:visible').first().locator('.tab[data-view="global"]').click();
    await view.focus();
    const step = async (key, expected, label, repeat = false) => {
      if (repeat) await page.keyboard.down(key);
      else await page.keyboard.press(key);
      await frame(page);
      const m = await measure(view);
      assert.equal(m.selected, expected, label);
      anchored(m, label);
      return m;
    };
    const top = await measure(view);
    assert.ok(top.keys.length >= 11);
    assert.ok(
      top.keys.slice(0, 11).every((key, i) => key === notes[i].id),
      'ordered real notes',
    );
    assert.equal(top.scroll, 0);
    for (let i = 0; i < 10; i++) {
      const m = await step('j', notes[i].id, `j ${i + 1}`);
      if (i === 0) assert.equal(m.scroll, 0, 'head clamped');
      assert.ok(
        i % 2 === 0 ? m.height > m.viewport : m.height < m.viewport / 3,
        'short/tall fixture',
      );
      if (shots && name === 'chromium' && i >= 1 && i < 5) {
        const path = `${shots}/${width}-${i}.png`;
        await page.screenshot({ path });
        const bounds = await view.boundingBox();
        const y = Math.round(m.top + m.anchor);
        execFileSync('convert', [
          path,
          '-stroke',
          '#ef754d',
          '-strokewidth',
          '1',
          '-draw',
          `line ${Math.round(bounds.x)},${y} ${Math.round(bounds.x + bounds.width - 1)},${y}`,
          path,
        ]);
      }
    }
    for (let i = 8; i >= -1; i--) await step('k', notes[Math.max(i, 0)].id, `k ${9 - i}`);
    await page.keyboard.press('Escape');
    assert.equal((await measure(view)).selected, undefined);
    for (let i = 0; i < 10; i++) await step('j', notes[i].id, `single ${i}`);
    const single = await measure(view);
    await page.keyboard.press('Home');
    // Home asks the Worker for a fresh head; let its jump settle before starting repeat.
    await page.waitForTimeout(500);
    await page.waitForFunction(() => {
      const v = document.querySelector('.pane.cur .view.feed');
      return v?.scrollTop === 0 && !v.querySelector('.sel');
    });
    for (let i = 0; i < 10; i++) await page.keyboard.down('j');
    await page.keyboard.up('j');
    await frame(page);
    const held = await measure(view);
    assert.equal(held.selected, single.selected, 'repeating j has same selection');
    anchored(held, 'held j');
    if (sibling)
      assert.equal((await measure(other)).scroll, sibling.scroll, 'inactive tile unchanged');
    await step('ArrowDown', notes[10].id, 'ArrowDown');
    await step('ArrowUp', notes[9].id, 'ArrowUp');
    // A real pointer press on the current row clears the visible keyboard selection but keeps its key.
    const box = await view.boundingBox();
    const textBox = await view.locator('.list > .sel .text').boundingBox();
    await page.waitForTimeout(450);
    await page.mouse.move(textBox.x + 12, textBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 6);
    await page.mouse.up();
    await frame(page);
    const pointer = await measure(view);
    assert.ok(Math.abs(pointer.scroll - held.scroll) <= 1, 'pointer does not scroll');
    assert.equal(pointer.selected, undefined, 'pointer selection is not painted');
    await step('j', held.selected, 'first step after pointer');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, Math.ceil(box.height * 3));
    await page.waitForTimeout(400);
    const wheeled = await measure(view);
    assert.notEqual(wheeled.firstVisible, held.selected);
    await step('j', wheeled.firstVisible, 'after wheel');
    // Walk into the next retained window, then the actual end. Never use a synthetic spacer.
    let m = await measure(view);
    let at = notes.findIndex((note) => note.id === m.selected);
    let loaded = m.keys.length;
    let attempts = 0;
    while (at < notes.length - 1) {
      assert.ok(++attempts < notes.length + 20, 'bounded paging steps');
      await page.keyboard.press('j');
      await frame(page);
      m = await measure(view);
      if (m.selected === notes[at].id) {
        await view.locator(`.list > [data-key="${notes[at + 1].id}"]`).waitFor({ timeout: 15000 });
        await frame(page);
        m = await measure(view);
        anchored(m, 'anchor after window arrived');
        assert.ok(m.keys.includes(notes[at + 1].id), `paging stalled at ${at}`);
        continue;
      }
      at++;
      assert.equal(m.selected, notes[at].id, 'sequential selection across paging');
      anchored(m, `paging ${at}`);
      if (at === 59) {
        assert.equal(m.keys.length, 60, 'delayed page must still be pending');
        assert.ok(Math.abs(m.scroll - m.max) <= 2, 'temporary short tail clamps');
        await view.locator(`.list > [data-key="${notes[60].id}"]`).waitFor({ timeout: 15000 });
        await frame(page);
        m = await measure(view);
        assert.equal(m.selected, notes[59].id, 'window retains selection');
        assert.ok(Math.abs(m.offset - m.anchor) <= 2, 'temporary clamp resolves to quarter');
      }
      if (m.keys.length !== loaded) {
        loaded = m.keys.length;
        await page.waitForTimeout(200);
        anchored(await measure(view), `settled window ${at}`);
      }
    }
    const last = await measure(view);
    assert.ok(Math.abs(last.scroll - last.max) <= 2, 'short final row clamps at the end');
    for (let i = 0; i < 3; i++) await step('j', notes.at(-1).id, 'end repeat');
    const final = await measure(view);
    assert.equal(final.scroll, last.scroll, 'no end jitter');
    assert.equal(final.tail, top.tail, 'no padding added');
    assert.deepEqual(errors, []);
    console.log(
      'ok step anchor',
      name,
      width,
      'retained',
      top.keys.length,
      '->',
      final.keys.length,
    );
  } finally {
    await context.close();
  }
}
try {
  for (const [name, engine] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    const browser = await engine.launch(
      name === 'chromium'
        ? {
            args: ['--no-sandbox'],
            ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
          }
        : {},
    );
    try {
      for (const width of [1440, 390]) await run(browser, name, width);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  relay.close();
}
