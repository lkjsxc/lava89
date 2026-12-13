import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  address,
  clock,
  exact,
  first,
  hash,
  hinted,
  next,
  slow,
  withNappletTabsFixture,
} from './napplet-tabs-fixture.mjs';

const capture = process.env.LAVA89_NAPPLET_CAPTURES;
if (capture) mkdirSync(capture, { recursive: true });
const home = (p) => p.locator('.napplets-home:visible');
const thread = (p) => p.locator('.view[data-kind="thread"]:visible');
const runtime = (p) =>
  p.locator('.tab:is([data-view="napplet"], [data-view^="napplet~"], [data-view^="applet"])');
const current = (p) => p.locator('.pane.cur .tab.active');
const note = (view, id) => view.locator(`.note[data-note="${id}"]`);
const frame = (p) =>
  p.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
const open = (row) => row.getByRole('button', { name: 'Open napplet', exact: true }).click();
const tabs = (p, kind) => p.locator(`.tab[data-view="${kind}"]`);
const shoot = async (p, scene) => {
  if (capture) await p.screenshot({ path: join(capture, `${scene}.png`), animations: 'disabled' });
};
const ready = (p) => frame(p).locator('#napplet-fixture').waitFor();
const menu = async (p) => {
  await p.locator('.pane.cur .strip').getByTitle('Tile menu', { exact: true }).click();
  return p.locator('.menu:visible');
};
async function signIn(p, base) {
  await p.goto(base);
  await p.locator('.acct.out').click();
  await p.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
  await p.locator('.acct:not(.out)').waitFor();
  await home(p).waitFor();
}

await withNappletTabsFixture(
  async ({ base, context, requests, errors, hintedRelay, hintConnections }) => {
    for (const width of [390, 1440]) {
      for (const theme of ['light', 'dark']) {
        const scene = `${width}-${theme}`;
        const ctx = await context(width, theme);
        try {
          const p = await ctx.newPage();
          p.setDefaultTimeout(15000);
          await signIn(p, base);
          // The row with the later revision wins the discovery address.
          const card = note(home(p), next.id);
          await card.waitFor();
          await home(p).locator('.napplet-filter').waitFor();
          // No declared version: no version line, rather than a hash prefix.
          assert.equal(await card.locator('.napplet-version').count(), 0);
          assert.deepEqual(
            await card.evaluate((row) => [
              row.querySelector('.napplet-post .btn').classList.contains('primary'),
              getComputedStyle(row.querySelector('.napplet-post .btn')).height,
              getComputedStyle(row.querySelector('.acts .act')).height,
            ]),
            [false, width === 390 ? '40px' : '28px', width === 390 ? '40px' : '28px'],
          );
          const grouped = card.locator('..');
          await p.waitForFunction((wide) => {
            const view = document.querySelector('.napplets-home:not([hidden])');
            return Boolean(
              view?.querySelector(`.event-collection > .note:nth-child(${wide ? 6 : 3})`),
            );
          }, width === 1440);
          assert.equal(await grouped.locator(':scope > .note').count(), width === 1440 ? 6 : 3);
          assert.equal(
            await grouped.evaluate((e) => getComputedStyle(e).display),
            width === 1440 ? 'grid' : 'block',
          );
          const boxes = await grouped.locator(':scope > .note').evaluateAll((rows) =>
            rows.slice(0, 2).map((e) => {
              const box = e.getBoundingClientRect();
              return [box.x, box.y];
            }),
          );
          assert.equal(boxes[0][1] === boxes[1][1], width === 1440);
          assert.equal(boxes[0][0] === boxes[1][0], width === 390);
          if (width === 1440) {
            await card.evaluate((e) => e.focus());
            await p.keyboard.press('j');
            await p.keyboard.press('j');
            assert.equal(
              await p.evaluate(() => document.activeElement.dataset.key),
              await grouped.locator(':scope > .note').nth(1).getAttribute('data-key'),
            );
            await p.keyboard.press('k');
            await home(p).evaluate((e) => {
              e.scrollTop = 0;
            });
            await home(p).locator('input').first().click();
            await home(p).locator('input').first().blur();
          }
          if (width === 1440 && theme === 'light') {
            const tile = home(p).locator('..');
            for (const [tileWidth, preview, layout] of [
              [679, 3, 'block'],
              [680, 6, 'grid'],
            ]) {
              await tile.evaluate((e, value) => {
                e.style.width = `${value}px`;
              }, tileWidth);
              await grouped.locator(`:scope > .note:nth-child(${preview})`).waitFor();
              // Yours fills its preview; no section shows more. All napplets holds only what Yours does not
              // (each napplet appears once), here the two bundled ones.
              await p.waitForFunction(
                (n) =>
                  [...document.querySelectorAll('.napplets-home .event-collection')].every(
                    (e) => e.querySelectorAll(':scope > .note').length <= n,
                  ),
                preview,
              );
              assert.equal(await grouped.locator(':scope > .note').count(), preview);
              assert.equal(await grouped.evaluate((e) => getComputedStyle(e).display), layout);
              if (tileWidth === 680) {
                const columns = await grouped.evaluate((e) =>
                  getComputedStyle(e).gridTemplateColumns.split(' '),
                );
                assert.equal(columns.length, 2);
              }
            }
            await tile.evaluate((e) => {
              e.style.width = '';
            });
            await card.evaluate((e) => e.focus());
            await p.keyboard.press('Escape');
            await home(p).evaluate((e) => {
              e.scrollTop = 0;
            });
          }
          await shoot(p, `${scene}-home`);
          await card.locator('.napplet-post b').click();
          await note(thread(p), next.id).locator('.napplet-post b').waitFor();
          assert.equal(await runtime(p).count(), 0);
          const reply = thread(p).locator('.tsay textarea');
          await reply.waitFor();
          await note(thread(p), next.id).locator('.a-reply').click();
          assert.equal(await reply.evaluate((e) => e === document.activeElement), true);
          await reply.fill('A reply draft');
          await thread(p).getByText('No replies yet.', { exact: true }).waitFor();
          await shoot(p, `${scene}-event-reply`);
          await tabs(p, 'napplets').click();
          await card.locator('.a-more').click();
          await p.getByRole('menuitem', { name: 'Save napplet' }).click();
          await home(p).getByRole('heading', { name: 'Saved', exact: true }).waitFor();
          await card.locator('.a-more').click();
          await p.getByRole('menuitem', { name: 'Remove from saved napplets' }).click();
          await home(p)
            .getByRole('heading', { name: 'Saved', exact: true })
            .waitFor({ state: 'hidden' });
          for (let press = 0; press < 3; press++) {
            await open(card);
            await ready(p);
            assert.equal(await runtime(p).count(), 1);
            if (press !== 2) await tabs(p, 'napplets').click();
          }
          const running = await current(p).getAttribute('data-view');
          const items = await menu(p);
          assert.equal(
            await items.getByRole('menuitem', { name: 'About', exact: true }).count(),
            0,
          );
          assert.doesNotMatch(await items.innerText(), /Split right|Split down/);
          await items.getByRole('menuitem', { name: 'Open this post', exact: true }).waitFor();
          await shoot(p, `${scene}-running-menu`);
          await p.keyboard.press('Escape');
          if (width === 1440 && theme === 'light') {
            const feed = p.locator('.view[data-kind="profile"]:visible');
            for (let press = 0; press < 3; press++) {
              await tabs(p, 'profile').click();
              await open(note(feed, next.id));
              await ready(p);
              assert.equal(await runtime(p).count(), 1);
              assert.equal(await current(p).getAttribute('data-view'), running);
            }
            const before = requests.get(`/artifact/${hash}`);
            assert.ok(before > 0, 'the Worker fetched the fixture bytes on first open');
            await p.clock.install();
            await tabs(p, 'napplets').click();
            assert.equal(await p.locator('iframe.napplet-frame').count(), 1);
            await p.clock.fastForward(11 * 60 * 1000);
            assert.equal(await p.locator('iframe.napplet-frame').count(), 0);
            await tabs(p, running).click();
            await ready(p);
            assert.equal(requests.get(`/artifact/${hash}`), before);
            console.log('ok runner rebuilt after 11 minutes with zero artifact requests');
            for (const pointer of [
              address(first, hintedRelay),
              exact(first, hintedRelay),
              exact(next),
            ]) {
              await p.goto(`${base}/open/${pointer}`);
              await ready(p);
              assert.equal(await runtime(p).count(), 1);
              assert.equal(await current(p).getAttribute('data-view'), running);
            }
            assert.equal(
              requests.get(`/artifact/${hash}`),
              before,
              'a new Worker uses the durable artifact cache',
            );
            console.log(
              'ok three home, feed and link opens reuse one tab across manifest revisions',
            );
          }
        } finally {
          await ctx.close();
        }
        const offline = await context(width, theme, true);
        try {
          const p = await offline.newPage();
          p.setDefaultTimeout(15000);
          await p.goto(base);
          await note(home(p), clock.event.id).locator('.napplet-post b').waitFor();
          await tabs(p, 'applet~4').click();
          await frame(p).locator('#time').waitFor();
          await offline.setOffline(true);
          await (await menu(p))
            .getByRole('menuitem', { name: 'Open this post', exact: true })
            .click();
          await note(thread(p), clock.event.id).locator('.napplet-post b').waitFor();
          assert.equal(
            await note(thread(p), clock.event.id).locator('.napplet-post b').textContent(),
            'Clock',
          );
          assert.equal(await thread(p).getByText('Nothing here.', { exact: true }).count(), 0);
          await thread(p).getByText('Replies load when you are online.', { exact: true }).waitFor();
          await shoot(p, `${scene}-offline-clock`);
        } finally {
          await offline.close();
        }
        console.log(
          `ok ${scene} home, exact event and Reply, running menu, offline Clock and legacy layout`,
        );
      }
    }
    const ctx = await context(1440, 'light');
    try {
      const p = await ctx.newPage();
      p.setDefaultTimeout(15000);
      const before = hintConnections();
      await p.goto(`${base}/open/${exact(hinted, hintedRelay)}`);
      await ready(p);
      assert.ok(hintConnections() > before, 'the separate hint-only relay was contacted');
      await p.goto(`${base}/open/${exact(slow)}`);
      await p.getByText(/^Still loading… \S+$/, { exact: true }).waitFor();
      await frame(p).locator('#napplet-fixture').getByText('Slow fixture ready').waitFor();
      console.log('ok /open/ resolves a hint-only relay and slow artifact shows its host');
    } finally {
      await ctx.close();
    }
    assert.deepEqual(errors, [], 'browser page errors');
  },
);
