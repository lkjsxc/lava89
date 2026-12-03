// Compare the same reply in two ordinary mock-engine tabs, in the real browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const baseline = process.argv.includes('--baseline');
const out = process.argv.find((arg) => arg.startsWith('--out='))?.slice(6);
if (out) mkdirSync(out, { recursive: true });
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;
const results = [];
try {
  const [data] = await once(server.stdout, 'data');
  const base = String(data).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme: theme,
        hasTouch: width < 600,
      });
      try {
        await context.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
        );
        await context.routeWebSocket('**/*', (socket) => socket.close());
        await context.addInitScript(() => {
          localStorage.setItem('lkjstr:mock', '{"live":false}');
          localStorage.setItem(
            'lkjstr:layout:main',
            JSON.stringify({
              type: 'pane',
              id: 'comparison',
              tabs: ['home', 'notifications'],
              active: 'home',
            }),
          );
        });
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        await page.goto(base);
        const measurements = {};
        for (const kind of ['home', 'notifications']) {
          await page.locator(`.pane.cur .tab[data-view="${kind}"]`).click();
          const view = page.locator(`.view[data-kind="${kind}"]:visible`);
          const reply = view.locator('.note[data-note^="00002649"]:has(> .rparent)');
          await reply.waitFor();
          await reply.scrollIntoViewIfNeeded();
          const m = await reply.evaluate((note) => {
            const parent = note.querySelector(':scope > .rparent');
            const row = note.querySelector(':scope > .nrow');
            const body = row.querySelector('.nmain');
            const rpbody = parent.querySelector('.rpbody');
            const box = (element) => {
              const r = element.getBoundingClientRect();
              return {
                width: r.width,
                height: r.height,
                indent: r.left - note.getBoundingClientRect().left,
              };
            };
            const p = getComputedStyle(parent);
            const n = getComputedStyle(note);
            return {
              id: note.dataset.note,
              parentId: parent.dataset.parent,
              note: box(note),
              body: box(body),
              text: box(body.querySelector('.content > .text')),
              parent: box(parent),
              parentBody: box(rpbody),
              parentText: box(parent.querySelector('.rptext')),
              parentAvatar: box(parent.querySelector('.av')),
              replyAvatar: box(row.querySelector('.av')),
              padding: n.padding,
              parentPaddingBottom: p.paddingBottom,
              parentFontSize: getComputedStyle(rpbody).fontSize,
              parentLineHeight: getComputedStyle(rpbody).lineHeight,
              parentNameWeight: getComputedStyle(parent.querySelector('.rphead .name')).fontWeight,
              connectorTop: getComputedStyle(parent, '::before').top,
              connectorBottom: getComputedStyle(parent, '::before').bottom,
              connectorWidth: getComputedStyle(parent, '::before').width,
              textNameGap: Math.round(
                row.querySelector('.nhead').getBoundingClientRect().top -
                  parent.querySelector('.rptext').getBoundingClientRect().bottom,
              ),
              rail: note.closest('.view').classList.contains('has-time-rail'),
              unread: note.classList.contains('unread'),
            };
          });
          measurements[kind] = m;
          assert(m.id && m.parentId && m.body.width > 100);
          if (out) {
            await reply.screenshot({ path: `${out}/${kind}-${width}-${theme}.png` });
          }
        }
        const { home, notifications } = measurements;
        assert.equal(home.id, notifications.id);
        assert.equal(home.parentId, notifications.parentId);
        results.push({ width, theme, ...measurements });
        console.log(JSON.stringify(results.at(-1)));
        if (!baseline) {
          // Both feeds reserve the same rail. The note and parent must use identical geometry and styles.
          const comparable = ({ unread: _unread, ...rest }) => rest;
          assert.equal(home.padding, '17px 12px 12px');
          assert.equal(home.parentPaddingBottom, '22px');
          assert.equal(home.parentFontSize, '14px');
          assert.equal(home.connectorTop, '40px');
          assert.equal(home.connectorBottom, '4px');
          assert.equal(home.connectorWidth, '2px');
          assert.equal(home.textNameGap, 22);
          assert.equal(home.parentAvatar.width, 36);
          assert.equal(home.replyAvatar.width, 36);
          assert.deepEqual(
            comparable(notifications),
            comparable(home),
            `${width} ${theme}: reply layout differs`,
          );
        }
      } finally {
        await context.close();
      }
    }
  }
  if (out) writeFileSync(`${out}/measurements.json`, JSON.stringify(results, null, 2));
  console.log(baseline ? 'ok baseline measurements' : 'ok reply shared layout');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
process.exit(0);
