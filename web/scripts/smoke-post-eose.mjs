// Real Worker/WASM. Fresh browser contexts and loopback-only relay paths.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { accounts } from './smoke-signer-support.mjs';

const paintBound = 1500; // generous CI budget, far below any read/EOSE timeout
const ackDelay = 2200;
const modes = [
  { name: 'withheld-eose', eose: false, writes: ['fast'] },
  { name: 'delayed-ok', eose: true, writes: ['late'] },
  { name: 'silent-peer', eose: false, writes: ['fast', 'silent'] },
];

async function observe(context, config, pubkey, content, reply) {
  await context.addInitScript(
    ({ config, pubkey, content, reply }) => {
      const routes = JSON.stringify(config);
      for (const account of ['', pubkey]) localStorage.setItem(`lkjstr:relays:${account}`, routes);
      const stamps = (window.postTiming = {});
      const mark = (name) => (stamps[name] ??= Date.now());
      let req;
      const observePort = (port) => {
        const post = port.postMessage.bind(port);
        port.postMessage = (message, ...rest) => {
          if (
            message.t === 'act' &&
            message.action.a === 'publish' &&
            message.action.what.k === 'note'
          ) {
            req = message.req;
            mark('dispatch');
          }
          if (req && message.req === req && message.t === 'signed') mark('signReturn');
          return post(message, ...rest);
        };
        window.postStats = () =>
          new Promise((resolve, reject) => {
            const statsReq = crypto.randomUUID();
            const timer = setTimeout(() => {
              port.removeEventListener('message', receive);
              reject(Error('stats timeout'));
            }, 3000);
            function receive({ data }) {
              if (data.t !== 'stats' || data.req !== statsReq) return;
              clearTimeout(timer);
              port.removeEventListener('message', receive);
              resolve(data.stats.signing?.recent?.filter((sample) => sample.kind === 1).at(-1));
            }
            port.addEventListener('message', receive);
            post({ t: 'stats', req: statsReq });
          });
        port.addEventListener('message', ({ data }) => {
          if (data.t === 'accounts' && data.active)
            localStorage.setItem(`lkjstr:relays:${data.active}`, routes);
          if (!req || data.req !== req) return;
          if (data.t === 'sign') mark('signRequest');
          if (data.t === 'publish.signed') mark('signed');
          if (data.t === 'result') mark(data.ok ? 'result' : 'error');
        });
      };
      for (const type of ['SharedWorker', 'Worker']) {
        const Native = window[type];
        if (!Native) continue;
        window[type] = class extends Native {
          constructor(...args) {
            super(...args);
            observePort(this.port ?? this);
          }
        };
      }
      const visible = (el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
      };
      const contains = (selector) =>
        [...document.querySelectorAll(selector)].some(
          (el) => visible(el) && el.textContent.includes(content),
        );
      document.addEventListener(
        'click',
        (event) => {
          const button = event.target.closest('button.primary');
          if (button?.textContent.trim() !== (reply ? 'Reply' : 'Post')) return;
          const composer = button.closest('.compose');
          if (!composer?.querySelector('textarea')?.value.includes(content)) return;
          mark('press');
          const thread = '.view[data-kind="thread"]';
          const home = '.view[data-kind="home"]';
          const timeline = reply ? thread : home;
          const paint = () => {
            if (composer.querySelector('textarea')?.value === '') mark('cleared');
            if (contains(`${home} .note, ${thread} .note`)) mark('localPaint');
            if (contains(`${timeline} .note[data-note]:not(.home-draft)`)) mark('timeline');
            if (composer.querySelector('.csend')?.dataset.phase === 'sent') mark('sent');
            if (!(stamps.sent && stamps.timeline) && Date.now() - stamps.press < 15_000)
              requestAnimationFrame(paint);
          };
          requestAnimationFrame(() => requestAnimationFrame(paint));
        },
        true,
      );
      window.nostr = {
        getPublicKey: async () => pubkey,
        async signEvent(event) {
          if (event.kind === 1) mark('extensionCall');
          const signed = await window.fixtureSign(event);
          if (event.kind === 1) mark('extensionReturn');
          return signed;
        },
      };
    },
    { config, pubkey, content, reply },
  );
}

async function signIn(page, signer, bunker) {
  await page.locator('.acct.out').click();
  const add = page.locator(accounts);
  if (signer === 'remote') {
    await add.locator('input').first().fill(bunker);
    await add.locator('input').first().press('Enter');
  } else {
    await add.locator(`[data-f="${signer === 'local' ? 'create' : 'extension'}"]`).click();
  }
  await page.locator('.acct:not(.out)').waitFor();
  if (signer === 'local') await page.locator('.kbox [data-f="done"]').click();
}

async function scenario(browser, fixture, mode, signer, reply) {
  const name = [mode.name, signer, reply ? 'reply' : 'post'].join('-');
  const content = `EOSE fixture ${randomUUID()}`;
  let reqs = 0;
  let eoses = 0;
  const routes = fixture.caseRoutes(
    name,
    mode.writes,
    signer === 'remote' ? ['fast'] : [],
    content,
    {
      eose: mode.eose,
      seedWriters: true,
      lateMs: ackDelay,
      wire(_route, [kind]) {
        if (kind === 'REQ') reqs++;
      },
      response(_route, [kind]) {
        if (kind === 'EOSE') eoses++;
      },
    },
  );
  const row = { name, stages: {}, wire: [] };
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
  });
  let page;
  const errors = [];
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${fixture.base}/`) ? route.continue() : route.abort(),
    );
    await seedLayouts(context);
    await context.exposeFunction('fixtureSign', fixture.sign);
    await observe(
      context,
      routes.writeUrls.map((url) => ({
        url,
        read: true,
        write: true,
        search: true,
      })),
      fixture.pubkey,
      content,
      reply,
    );
    page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.name));
    await page.goto(fixture.base);
    await page.locator('.view[data-kind="global"] .note[data-note]').first().waitFor();
    await signIn(page, signer, routes.bunkerUrl);
    // Key creation temporarily selects the backup/account tab in Home's pane.
    // Measure the same visible reader layout for all three signer paths.
    if (!(await page.locator('.view[data-kind="home"]:visible').count()))
      await page.locator('.tab[data-view="home"]').click();
    await page.locator('.view[data-kind="home"]:visible').waitFor();
    let view = page.locator('.view[data-kind="compose"]:visible');
    if (reply) {
      await page
        .locator('.view[data-kind="global"]:visible .note[data-note] .text')
        .first()
        .click();
      view = page.locator('.view[data-kind="thread"]:visible .tsay');
    }
    await view.locator('textarea').fill(content);
    routes.begin();
    await view.getByRole('button', { name: reply ? 'Reply' : 'Post', exact: true }).click();
    await page.waitForFunction(() => window.postTiming.sent && window.postTiming.timeline, null, {
      timeout: 12_000,
    });
    assert.equal(errors.length, 0, 'browser page errors');
  } catch (error) {
    row.failure = error.message.split('\n')[0];
    if (page) {
      row.views = await page
        .evaluate(
          (text) =>
            [...document.querySelectorAll('.view')].map((el) => ({
              kind: el.dataset.kind,
              visible: el.getBoundingClientRect().width > 0,
              matches: [...el.querySelectorAll('.note')]
                .filter((n) => n.textContent.includes(text))
                .map((n) => ({
                  cls: n.className,
                  rect: n.getBoundingClientRect().toJSON(),
                  text: n.textContent.includes(text),
                })),
              state: el.querySelector('.fstate')?.textContent,
              scrollTop: el.scrollTop,
            })),
          content,
        )
        .catch(() => []);
    }
  } finally {
    const t = (await page?.evaluate(() => window.postTiming).catch(() => ({}))) ?? {};
    row.stages = t.press
      ? Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v - t.press]))
      : {};
    row.wire = routes.marks.map(({ at, ...mark }) => ({ ...mark, ms: at - (t.press ?? at) }));
    row.signing = await page?.evaluate(() => window.postStats?.()).catch(() => undefined);
    if (row.signing && row.stages.dispatch !== undefined) {
      const sample = row.signing;
      for (const [key, field] of [
        ['workerSignStart', 'startMs'],
        ['workerSignReturn', 'responseMs'],
        ['workerVerified', 'signedMs'],
      ]) {
        if (sample[field] != null)
          row.stages[key] = Math.round(row.stages.dispatch + sample[field] - sample.enqueueMs);
      }
    }
    row.reqs = reqs;
    row.eoses = eoses;
    await context.close();
  }
  const { stages } = row;
  try {
    assert.ok(!row.failure, row.failure);
    assert.ok(row.reqs > 0, 'no actual REQ');
    assert.ok(mode.eose ? row.eoses > 0 : row.eoses === 0, 'incorrect EOSE mode');
    const ok = row.wire.find((m) => m.type === 'ok');
    const write = row.wire.find((m) => m.type === 'write');
    assert.ok(write && ok, 'no real EVENT/OK');
    assert.ok(
      Number.isFinite(stages.workerSignStart) && Number.isFinite(stages.workerSignReturn),
      'missing worker signing trace',
    );
    assert.ok(write.ms < paintBound, 'EVENT transmission exceeds bound');
    assert.ok(stages.cleared < paintBound, 'composer clear exceeds bound');
    assert.ok(stages.localPaint < paintBound, 'local paint exceeds bound');
    assert.ok(stages.timeline < paintBound, 'signed timeline insertion exceeds bound');
    assert.ok(
      stages.sent >= ok.ms && stages.sent - ok.ms < paintBound,
      'Sent did not follow first OK',
    );
    if (mode.name === 'delayed-ok') {
      assert.ok(
        ok.ms - write.ms >= ackDelay - 20 && stages.localPaint < ok.ms,
        'paint waited on OK',
      );
    }
    if (mode.name === 'silent-peer') {
      assert.ok(
        row.wire.some((m) => m.type === 'write' && m.route === 'silent'),
        'silent relay not attempted',
      );
      assert.ok(!row.wire.some((m) => m.type === 'ok' && m.route === 'silent'));
    }
  } catch (error) {
    row.failure ??= error.message;
  }
  console.log(JSON.stringify(row));
  return row;
}

const report = [];
const fixture = await postFixture(resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist'));
let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const mode of modes)
    for (const signer of ['local', 'extension', 'remote'])
      for (const reply of [false, true])
        if (
          !process.env.LAVA89_EOSE_CASE ||
          [mode.name, signer, reply ? 'reply' : 'post'].join('-') === process.env.LAVA89_EOSE_CASE
        )
          report.push(await scenario(browser, fixture, mode, signer, reply));
} finally {
  await browser?.close();
  await fixture.close();
  if (process.env.LAVA89_EOSE_REPORT)
    await writeFile(process.env.LAVA89_EOSE_REPORT, JSON.stringify(report, null, 2) + '\n');
}
process.exit(!report.length || report.some((row) => row.failure) ? 1 : 0);
