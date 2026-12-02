import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export const retentionTag = 'napplet-keep-probe';
export const retentionArtifact = `<!doctype html><body>
<button id="increment">Increment</button><output id="counter">0</output>
<output id="events">0</output><output id="theme">0</output>
<script>
let counter = 0, events = 0, theme = 0;
document.querySelector('#increment').onclick = () => {
  document.querySelector('#counter').textContent = ++counter;
};
napplet.theme.onChanged(() => document.querySelector('#theme').textContent = ++theme);
napplet.shell.ready().then(() => {
  const sub = napplet.relay.subscribe({kinds:[1], '#t':['${retentionTag}'],limit:20});
  sub.onEvent(() => document.querySelector('#events').textContent = ++events);
});
</script></body>`;

const wait = async (condition, description) => {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (condition()) return;
    await delay(50);
  }
  throw Error(`Timed out: ${description}`);
};

export async function checkNappletRetention({ context, signIn, fixtureRef, wire, relay, signed }) {
  for (const width of [1440, 390]) {
    // Include the appendChild-only browser path at phone width.
    const ctx = await context(width, 'light', width === 1440);
    try {
      const page = await ctx.newPage();
      let loads = 0;
      page.on('framenavigated', (frame) => {
        if (/\/napplet-frame-[a-f0-9]+\.html$/.test(frame.url())) loads++;
      });
      await signIn(page);
      const pane = page.locator('.pane.cur');
      const paneId = await pane.getAttribute('data-pane');
      const tile = page.locator(`.pane[data-pane="${paneId}"]`);
      const ordinary = await tile.locator('.tab.active').getAttribute('data-view');
      const tab = (id) => tile.locator(`.tab[data-view="${id}"]`);
      const open = async () => {
        if (width < 500) {
          // Phone layout: New tab lives in the bar, not the tile menu.
          await page
            .locator('.bar')
            .getByTitle(/^New tab/)
            .click();
        } else {
          await tile.getByTitle('Tile menu', { exact: true }).click();
          await page
            .locator('.menu')
            .getByRole('button', { name: /^New tab/ })
            .click();
        }
        await tile
          .locator('.launcher:visible')
          .getByRole('button', { name: /^Napplets/ })
          .click();
        const launcher = tile.locator('.napplets-home:visible');
        await launcher.getByPlaceholder('Paste a napplet address or link').fill(fixtureRef);
        await launcher.getByRole('button', { name: 'Open napplet', exact: true }).click();
        const active = tile.locator('iframe.napplet-frame:visible');
        await active
          .contentFrame()
          .frameLocator('iframe[sandbox="allow-scripts"]')
          .locator('#increment')
          .waitFor();
        return tile.locator('.tab.active').getAttribute('data-view');
      };
      const first = await open();
      const firstFrame = tile.locator('iframe.napplet-frame:visible');
      await firstFrame.evaluate((frame) => {
        frame.dataset.retentionProbe = 'first';
      });
      const retained = tile.locator('iframe[data-retention-probe="first"]');
      const inner = retained.contentFrame().frameLocator('iframe[sandbox="allow-scripts"]');
      await inner.locator('#increment').click();
      await inner.locator('#increment').click();
      assert.equal(await inner.locator('#counter').textContent(), '2');
      const reqs = () => wire.filter(({ type }) => type === 'REQ').length;
      const closes = () => wire.filter(({ type }) => type === 'CLOSE').length;
      const active = () =>
        relay.activeFilters().some((filter) => filter['#t']?.includes(retentionTag));
      await wait(active, 'initial probe REQ');
      const assertLive = async () => {
        assert.equal(await retained.count(), 1);
        assert.equal(await inner.locator('#counter').textContent(), '2');
        assert.equal(loads, 1);
      };
      const hide = async (action) => {
        const before = closes();
        await action();
        try {
          await wait(() => closes() > before && !active(), 'probe CLOSE on hide');
        } catch (error) {
          console.error({
            width,
            before,
            reqs: reqs(),
            closes: closes(),
            active: active(),
            wire: wire.slice(-12),
            filters: relay.activeFilters().filter((filter) => filter['#t']?.includes(retentionTag)),
            pageHidden: await page.evaluate(() => document.hidden),
          });
          throw error;
        }
        await assertLive();
      };
      const show = async (action) => {
        const before = reqs();
        await action();
        await wait(() => reqs() > before && active(), 'probe REQ on resume');
        await assertLive();
      };
      for (let cycle = 0; cycle < 5; cycle++) {
        await hide(() => tab(ordinary).click());
        assert.equal(await retained.isVisible(), false);
        await show(() => tab(first).click());
        assert.equal(await retained.isVisible(), true);
      }

      // Headless Chromium does not change visibilityState when another page is
      // brought to front. Drive the real visibilitychange handler with the
      // browser's hidden/visibilityState contract, without modifying app code.
      const visibility = (hidden) =>
        page.evaluate((value) => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => (value ? 'hidden' : 'visible'),
          });
          document.dispatchEvent(new Event('visibilitychange'));
        }, hidden);
      for (let cycle = 0; cycle < 5; cycle++) {
        await hide(() => visibility(true));
        if (cycle === 0) {
          // No push is delivered while paused; on return a new relay event is delivered.
          const count = await inner.locator('#events').textContent();
          const theme = await inner.locator('#theme').textContent();
          relay.add(
            signed(`retention hidden event ${width}`, '', Math.floor(Date.now() / 1000) - 86400, {
              tags: [['t', retentionTag]],
            }),
          );
          await page.evaluate(() => {
            document.documentElement.lang = 'ja';
          });
          await delay(150);
          assert.equal(await inner.locator('#events').textContent(), count);
          assert.equal(await inner.locator('#theme').textContent(), theme);
          await show(() => visibility(false));
          await inner
            .locator('#events')
            .filter({ hasNotText: new RegExp(`^${count}$`) })
            .waitFor();
          await inner
            .locator('#theme')
            .filter({ hasNotText: new RegExp(`^${theme}$`) })
            .waitFor();
          await page.evaluate(() => {
            document.documentElement.lang = 'en';
          });
        } else await show(() => visibility(false));
      }
      console.log(
        `ok napplet state and relay pause ${width}px (5 tab + 5 visibility cycles, ${loads} runner load)`,
      );

      // Leave the first napplet hidden and fill all three retention slots.
      const others = [];
      for (let i = 0; i < 3; i++) {
        others.push(await open());
        await tile.locator('iframe.napplet-frame:visible').evaluate((frame, index) => {
          frame.dataset.retentionProbe = `other-${index}`;
        }, i);
      }
      assert.equal(await retained.count(), 1);
      assert.equal(await tile.locator('iframe.napplet-frame').count(), 4);
      await tab(ordinary).click();
      assert.equal(await retained.count(), 0, 'fourth hidden napplet evicts least recently shown');
      assert.equal(await tile.locator('iframe.napplet-frame').count(), 3);
      for (let i = 0; i < 3; i++)
        assert.equal(await tile.locator(`iframe[data-retention-probe="other-${i}"]`).count(), 1);
      await tab(first).click();
      const reloaded = tile.locator('iframe.napplet-frame:visible');
      await reloaded
        .contentFrame()
        .frameLocator('iframe[sandbox="allow-scripts"]')
        .locator('#counter')
        .waitFor();
      assert.equal(
        await reloaded
          .contentFrame()
          .frameLocator('iframe[sandbox="allow-scripts"]')
          .locator('#counter')
          .textContent(),
        '0',
      );
      console.log(`ok napplet hidden LRU ${width}px`);

      // Make a fresh deadline with the test clock installed before hiding.
      await page.clock.install();
      await reloaded.evaluate((frame) => {
        frame.dataset.retentionProbe = 'timeout';
      });
      const timed = tile.locator('iframe[data-retention-probe="timeout"]');
      await tab(ordinary).click();
      assert.equal(await timed.count(), 1);
      await page.clock.fastForward(599000);
      assert.equal(await timed.count(), 1);
      await page.clock.fastForward(2000);
      assert.equal(await timed.count(), 0, 'hidden napplet closes at ten minutes');
      await tab(first).click();
      await tile
        .locator('iframe.napplet-frame:visible')
        .contentFrame()
        .frameLocator('iframe[sandbox="allow-scripts"]')
        .locator('#counter')
        .waitFor();
      console.log(`ok napplet retention deadline ${width}px`);
    } finally {
      await ctx.close();
      await wait(
        () => !relay.activeFilters().some((filter) => filter['#t']?.includes(retentionTag)),
        'probe relay cleanup',
      );
    }
  }
}
