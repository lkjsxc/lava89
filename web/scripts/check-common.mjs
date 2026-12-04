// Exercise both mounted room lists in the packaged app. The real Worker boots signed out;
// only account and private room-list answers are supplied at the transport boundary.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium, webkit } from 'playwright-core';

function listFixture(nativeTransport) {
  return (options) => {
    const transport = nativeTransport(options);
    const owner = 'a'.repeat(64);
    const peer = 'b'.repeat(64);
    const author = { pubkey: owner, npub: '', name: 'Reader' };
    let receive;
    let list;
    let archive;
    const at = Date.now() - 3600000;
    const answer = () => {
      const last = {
        id: 'd'.repeat(64),
        conversation: 'c'.repeat(64),
        author: owner,
        participants: [owner, peer],
        at,
        text: 'See you tomorrow.',
        replyTo: null,
        subject: null,
        unread: false,
        legacy: archive,
      };
      receive({
        t: 'dm',
        sub: list,
        snapshot: {
          account: owner,
          people: [author, { pubkey: peer, npub: '', name: 'Mika' }],
          conversations: [
            {
              key: last.conversation,
              participants: last.participants,
              last,
              unread: archive ? 0 : 1,
            },
          ],
          messages: [],
          phase: 'live',
          more: false,
          undecryptable: 0,
        },
      });
    };
    window.commonList = {};
    return {
      ...transport,
      listen(fn) {
        receive = fn;
        transport.listen((msg) => {
          if (msg.t === 'ready') window.commonList.engine = msg.engine;
          fn(
            msg.t === 'accounts'
              ? { ...msg, accounts: [{ author, signer: 'local', unread: 0 }], active: owner }
              : msg,
          );
        });
      },
      post(msg, transfer) {
        if (
          msg.t === 'dm.open' &&
          !msg.query.unreadOnly &&
          !msg.query.conversation &&
          !msg.query.participants
        ) {
          list = msg.sub;
          archive = !!msg.query.archive;
          queueMicrotask(answer);
        } else if (msg.sub !== list || !list) transport.post(msg, transfer);
      },
    };
  };
}

const server = spawn(
  process.execPath,
  ['scripts/serve.ts', '--port=0', '--test-relay=ws://127.0.0.1:1', ...process.argv.slice(2)],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
try {
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('server exited');
    }),
  ]);
  const base = String(address).trim();
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const width of [390, 1440]) {
        for (const kind of ['messages', 'old-messages']) {
          const context = await browser.newContext({
            viewport: { width, height: 844 },
            locale: 'en-US',
            serviceWorkers: 'block',
          });
          try {
            await context.addInitScript((kind) => {
              localStorage.setItem(
                'lkjstr:layout:main',
                JSON.stringify({
                  type: 'pane',
                  id: 'common',
                  tabs: [kind, 'settings'],
                  active: kind,
                }),
              );
            }, kind);
            await context.route('**/*', (route) =>
              route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
            );
            await context.route(/\/engine-[0-9a-f]{16}\.js$/, (route) =>
              route.fulfill({
                contentType: 'text/javascript',
                body: `import {workerTransport as real} from '${new URL(route.request().url()).pathname}?native'; export const workerTransport = (${listFixture})(real);`,
              }),
            );
            const page = await context.newPage();
            page.setDefaultTimeout(12000);
            await page.goto(base);
            const view = page.locator(`.view[data-kind="${kind}"]:visible`);
            const row = view.locator('.list .chan').first();
            await row.waitFor();
            assert.match(await row.innerText(), /Mika/);
            assert.ok(await page.evaluate(() => window.commonList.engine));
            const time = row.locator('time');
            const before = await time.innerText();
            assert.match(before, /[0-9]{2}:[0-9]{2}$/);
            const title = await time.getAttribute('title');
            assert.match(await row.innerText(), /You: See you tomorrow\./);
            assert.equal(await row.locator('.cnew').count(), kind === 'messages' ? 1 : 0);
            await page.locator('.tab[data-view="settings"]').click();
            await page.locator('[data-entry="relativeTime"] input').check();
            await page.locator(`.tab[data-view="${kind}"]`).click();
            assert.equal(await time.innerText(), '1h');
            assert.equal(await time.getAttribute('title'), title);
            if (kind === 'messages') {
              await view.locator('input[type="search"]').fill('Mika');
              assert.equal(await row.getAttribute('role'), 'button');
              await row.press('Space');
            } else {
              assert.equal(await row.getAttribute('role'), 'link');
              await row.press('Enter');
            }
            await page
              .locator(
                `.view[data-kind="${kind === 'messages' ? 'message' : 'old-message'}"]:visible`,
              )
              .waitFor();
            console.log(`ok common ${kind} ${engine.name()} ${width}`);
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  const exited = once(server, 'exit');
  if (server.kill()) await exited;
}
