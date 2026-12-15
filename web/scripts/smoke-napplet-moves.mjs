import assert from 'node:assert/strict';

export async function checkNappletMoves({ context, signIn }) {
  for (const preserveMoves of [true, false]) {
    const ctx = await context(1440, 'light', preserveMoves);
    try {
      const page = await ctx.newPage();
      await signIn(page);
      assert.equal(
        await page.evaluate(() => typeof Element.prototype.moveBefore === 'function'),
        preserveMoves,
      );
      const faults = await page.evaluateHandle(() => {
        const seen = new Set();
        new MutationObserver(() => {
          for (const fault of document.querySelectorAll('.napplet-state:has(button)'))
            seen.add(fault.textContent);
        }).observe(document.body, { childList: true, subtree: true });
        return seen;
      });
      const checkFaults = async () =>
        assert.deepEqual(await faults.evaluate((seen) => [...seen]), []);

      const pane = (id) => page.locator(`.pane[data-pane="${id}"]`);
      const add = async (id) => {
        await pane(id).getByTitle('Tile menu', { exact: true }).click();
        await page
          .locator('.menu')
          .getByRole('menuitem', { name: /^New tab/ })
          .click();
      };
      const open = async (id, title) => {
        await add(id);
        await pane(id)
          .locator('.launcher')
          .getByRole('button', { name: /^Napplets/ })
          .click();
        // Napplet Home lists each napplet as its post (since 0785e0374): open it from the post bearing its name.
        await pane(id)
          .locator('.napplets-home .napplet-post')
          .filter({ has: page.locator('.napplet-pick > b', { hasText: title }) })
          .first()
          .getByRole('button', { name: 'Open napplet', exact: true })
          .click();
      };
      const outer = (id) => pane(id).frameLocator('iframe.napplet-frame');
      const inner = (id) => outer(id).frameLocator('iframe[sandbox="allow-scripts"]');
      // Pane a runs Lava lamp from its published address; pane e runs Clock, whose chosen section is kept in
      // device-local instance storage and must survive every layout move.
      const section = inner('e').locator('#app');
      const seconds = inner('e').locator('#hs[data-angle]');
      const checkClock = async () => {
        await seconds.waitFor({ state: 'attached' });
        const value = await seconds.getAttribute('data-angle');
        assert.match(value, /^\d+$/);
        // The Alarms section hides the dial; its second hand keeps turning underneath.
        await inner('e').locator(`#hs:not([data-angle="${value}"])`).waitFor({ state: 'attached' });
      };

      await open('a', /^Lava lamp/);
      await inner('a').locator('canvas').waitFor();
      await open('e', /^Clock/);
      await inner('e')
        .locator('#time')
        .filter({ hasText: /^\d\d:\d\d$/ })
        .waitFor();
      await inner('e').locator('#tabA').click();
      // Observe the committed choice before testing layout moves rather than racing its storage write.
      await section.evaluate(async () => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if ((await window.napplet.storage.instance.getItem('section')) === 'a') return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw Error('Clock section was not committed');
      });
      await checkFaults();

      await pane('e').locator('.tab[data-view="global"]').click();
      await pane('e').locator('.tab[title="Clock"]').click();
      const checkDraft = async () => {
        await inner('e')
          .locator('#app[data-tab="a"]')
          .waitFor({ timeout: 5000 })
          .catch((cause) => {
            throw Error('Clock section did not restore', { cause });
          });
        await checkFaults();
      };
      await checkDraft();
      await inner('a').locator('canvas').waitFor();
      await outer('a')
        .locator('body')
        .evaluate((body) => void (body.dataset.moveProbe = 'original'));

      await add('b');
      await checkDraft();
      await inner('a').locator('canvas').waitFor();
      assert.equal(await outer('a').locator('body').getAttribute('data-move-probe'), 'original');
      await pane('b').locator('.tab.active').click({ button: 'middle' });
      await checkDraft();

      const handle = await page.locator('.split.row > .handle').first().boundingBox();
      const before = await pane('a').boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y, { steps: 4 });
      await page.mouse.up();
      assert.ok((await pane('a').boundingBox()).width > before.width + 40);
      await checkDraft();
      await checkClock();

      // Maximize is in the tile menu at every width; one indigo button after "…" restores (smoke-zoom.ts).
      await pane('e').getByTitle('Tile menu', { exact: true }).click();
      await page.locator('.menu button', { hasText: /^Maximize tile/ }).click();
      await pane('e').and(page.locator('.pane.max')).waitFor();
      await checkDraft();
      await pane('e').locator('.zoom').click();
      await page.locator('.pane.max').waitFor({ state: 'detached' });
      await checkDraft();
      await checkClock();
      await checkFaults();
      console.log(`ok napplet layout ${preserveMoves ? 'with' : 'without'} moveBefore`);
    } finally {
      await ctx.close();
    }
  }
}
