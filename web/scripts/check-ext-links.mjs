import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { idOf } from '../src/engine/mock/world.ts';
import { fixture } from './ext-links-fixture.mjs';

const nappletUrl = 'https://outbound.example/artifact?q=a%2Fb#target';
const mobileUrl = 'https://mobile.twitter.com/aoi/status/123?s=20&t=a%2Fb#photo';
const nativeInit = readFileSync('../desktop/src/native-init.js', 'utf8');
const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
let browser;
const outbound = createServer((_request, response) => response.end('Local outbound response'));
try {
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`server exited: ${code}`);
    }),
  ]);
  const base = address.toString().trim();
  outbound.listen(0, '127.0.0.1');
  await once(outbound, 'listening');
  const bareUrl = `http://127.0.0.1:${outbound.address().port}/exact?q=a%2Fb#section`;
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      isMobile: width === 390,
      hasTouch: true,
      serviceWorkers: 'block',
      locale: 'en-US',
    });
    try {
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url === `${base}/ext-links-fixture.js`)
          return route.fulfill({ contentType: 'text/javascript', body: fixture });
        return url.startsWith(`${base}/`) ||
          url.startsWith(`http://127.0.0.1:${outbound.address().port}/`)
          ? route.continue()
          : route.fulfill({
              contentType: 'text/plain',
              body: 'Local response for an outbound URL',
            });
      });
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.addInitScript(() => {
        if (window !== window.top) return;
        localStorage.setItem('lkjstr:mock', '{"live":false}');
        if (localStorage.getItem('lkjstr:layout:main')) return; // a reload keeps the tabs the reader had
        const state = {
          type: 'pane',
          id: 'fixture',
          tabs: ['home'],
          active: 'home',
        };
        localStorage.setItem('lkjstr:layout:main', JSON.stringify(state));
      });
      const page = await context.newPage();
      page.setDefaultTimeout(6500);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      let opened = 0;
      context.on('page', () => {
        opened += 1;
      });
      const view = (kind) => page.locator(`.view[data-kind="${kind}"]:visible`).first();
      const snapshot = () =>
        page.evaluate(() => ({
          url: location.href,
          active: [...document.querySelectorAll('.tab.active')].map((tab) => tab.dataset.view),
          scroll: [...document.querySelectorAll('.view')]
            .filter((view) => view.offsetHeight > 0)
            .map((view) => [view.dataset.kind, view.scrollTop]),
          pageScroll: scrollY,
        }));
      // Rows that arrive above the link move scrollTop while the link holds its place on screen: wait them out.
      const settled = async () => {
        for (let last = await snapshot(), same = 0; ; ) {
          await page.waitForTimeout(100);
          const next = await snapshot();
          same = JSON.stringify(next) === JSON.stringify(last) ? same + 1 : 0;
          if (same === 5) return next;
          last = next;
        }
      };
      const input = async (link, mode) => {
        if (mode === 'enter') return page.keyboard.press('Enter');
        if (mode === 'mouse') return link.click();
        if (mode === 'middle') return link.click({ button: 'middle' });
        if (mode === 'ctrl') return link.click({ modifiers: ['Control'] });
        // Playwright's Chromium touchscreen sends CDP touch events at the clickable point.
        return link.tap();
      };
      const verify = async (kind, link, expected, modes = ['mouse', 'touch', 'enter']) => {
        for (const mode of modes) {
          // A row still arriving can be redrawn under the scroll: find it once more.
          await link.scrollIntoViewIfNeeded().catch(() => link.scrollIntoViewIfNeeded());
          await page.bringToFront();
          if (mode === 'enter') await link.focus();
          const before = await settled();
          assert.ok(before.active.length > 0, 'lava89 has an active tab');
          const count = opened;
          const [pop] = await Promise.all([
            context.waitForEvent('page', { timeout: 5500 }).catch((error) => {
              throw new Error(`${width} ${kind} ${mode}: ${error.message}`);
            }),
            input(link, mode),
          ]);
          await pop.waitForLoadState();
          assert.equal(pop.url(), expected, `${kind} ${mode} URL`);
          assert.equal(await pop.evaluate(() => opener), null);
          assert.equal(opened - count, 1, `${kind} ${mode} popup count`);
          assert.equal(context.pages().length, 2);
          await pop.close();
          assert.deepEqual(await snapshot(), before, `${kind} ${mode} workspace`);
        }
        console.log(`ok ${width} ${kind} ${modes.join('/')}`);
      };
      await page.goto(base);
      const home = view('home');
      const x = 'https://x.com/aoi/status/123';
      const twitter = 'https://twitter.com/aoi/status/123';
      const anchor = (parent, prefix, url) => parent.locator(`${prefix}[href="${url}"]`).first();
      await verify('inline x.com', anchor(home, '.text a', x), x);
      await verify('inline twitter.com', anchor(home, '.text a', twitter), twitter);
      await verify('X post', anchor(home, '.xsrc', x), x);
      await verify('Twitter post', anchor(home, '.xsrc', twitter), twitter);
      await verify(
        'post entity',
        anchor(home, '.xlink', 'https://x.com/hashtag/Reading'),
        'https://x.com/hashtag/Reading',
      );
      await verify(
        'link card',
        home.locator('.link-card[href="https://news.example/picture"]').first(),
        'https://news.example/picture',
      );
      const scroll = await home.evaluate((node) => node.scrollTop);
      assert.ok(scroll > 0, 'the Home list actually scrolled');

      const internalCount = opened;
      await home.locator('button.mnt').first().click();
      await view('profile').waitFor();
      assert.equal(opened, internalCount);
      assert.equal(page.url(), `${base}/`);

      await page.goto(`${base}/p/aoi`);
      await verify(
        'profile website',
        view('profile').locator('.pmeta a').first(),
        'https://example.jp/',
      );
      assert.equal(page.url(), `${base}/`);
      await page.goto(`${base}/notifications`);
      const notifications = view('notifications');
      const notification = notifications.locator('.xsrc').first();
      const notificationUrl = await notification.getAttribute('href');
      assert.match(notificationUrl, /^https:\/\/(x|twitter)\.com\//);
      await verify('notification post', notification, notificationUrl);
      await page.goto(`${base}/nostr:note1${idOf(9700).slice(0, 58)}`);
      const thread = view('thread');
      await thread.locator('.generic-disclosure').click();
      await verify(
        'generic URL tag',
        thread.locator('a.generic-value'),
        'https://example.org/meetup',
      );
      assert.equal(page.url(), `${base}/`);
      const beforeHashtag = opened;
      await thread
        .locator('button.generic-value')
        .filter({ hasText: /^nostr$/ })
        .click();
      await view('hashtag').waitFor();
      assert.equal(opened, beforeHashtag);

      await page.addScriptTag({ url: `${base}/ext-links-fixture.js` });
      await page.evaluate(
        ({ nappletUrl, mobileUrl, bareUrl }) => {
          const fixture = document.createElement('div');
          fixture.id = 'outbound-fixture';
          fixture.style.cssText =
            'position:fixed;z-index:9999;right:10px;bottom:10px;background:white';
          document.body.append(fixture);
          linkFixture.inline(fixture, mobileUrl);
          const bare = document.createElement('a');
          bare.href = bareUrl;
          bare.textContent = 'Unadorned link';
          fixture.append(bare);
          linkFixture.address(fixture, 'naddr1fixture');
          linkFixture.napplet(
            fixture,
            `<a id="external" href="${nappletUrl}">Napplet outbound</a>`,
          );
        },
        { nappletUrl, mobileUrl, bareUrl },
      );
      const box = page.locator('#outbound-fixture');
      await verify(
        'inline mobile.twitter.com with query and fragment',
        box.locator('a').first(),
        mobileUrl,
      );
      const bare = box.getByText('Unadorned link');
      await verify('unadorned HTTP anchor', bare, bareUrl, [
        'mouse',
        'touch',
        'enter',
        'middle',
        'ctrl',
      ]);
      assert.equal(await bare.getAttribute('target'), '_blank');
      assert.equal(await bare.getAttribute('rel'), 'noopener noreferrer');
      await verify(
        'unknown quote fallback',
        box.locator('.address-quote'),
        'https://njump.me/naddr1fixture',
      );
      const napplet = box.frameLocator('iframe.napplet-frame').frameLocator('iframe[sandbox]');
      const nappletAnchor = napplet.locator('#external');
      assert.equal(
        await nappletAnchor.evaluate((el) => el.ownerDocument.defaultView.origin),
        'null',
      );
      await verify('opaque napplet link', nappletAnchor, nappletUrl);
      const beforeSynthetic = opened;
      await nappletAnchor.evaluate((el) => {
        el.target = '_blank';
        el.click();
      });
      await page.waitForTimeout(100);
      assert.equal(opened, beforeSynthetic, 'synthetic napplet click cannot open a popup');
      assert.equal(await box.getAttribute('data-fault'), null);
      await page.evaluate(() => {
        window.openerCalls = [];
        window.__TAURI_INTERNALS__ = {
          invoke(command, payload) {
            window.openerCalls.push({ command, ...payload });
            return Promise.resolve();
          },
        };
      });
      // Install exactly the document-start glue that Tauri bundles.
      await page.evaluate(nativeInit);
      const beforeNative = await snapshot();
      const beforeNativePopups = opened;
      for (const link of [bare, nappletAnchor]) {
        for (const mode of ['mouse', 'touch', 'enter']) {
          if (mode === 'enter') await link.focus();
          await input(link, mode);
        }
      }
      await page.waitForFunction(() => window.openerCalls.length >= 6);
      assert.deepEqual(
        await page.evaluate(() => window.openerCalls),
        [bareUrl, bareUrl, bareUrl, nappletUrl, nappletUrl, nappletUrl].map((url) => ({
          command: 'open_external',
          url,
        })),
      );
      assert.equal(opened, beforeNativePopups);
      assert.deepEqual(await snapshot(), beforeNative);
      await page.evaluate(
        (path) => history.replaceState(null, '', path),
        `/nostr:note1${idOf(9700).slice(0, 58)}`,
      );
      await page.reload();
      await page.waitForURL(`${base}/`);
      await view('hashtag').waitFor();
      assert.deepEqual(
        (await snapshot()).active,
        beforeNative.active,
        'reload did not replay the incoming note',
      );
      assert.deepEqual(errors, []);
      console.log(`ok ${width} in-app routing and Tauri opener IPC`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.kill();
  outbound.close();
}
