import assert from 'node:assert/strict';

const noteText = 'Daily note retained through layout changes';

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
        await pane(id).locator('.napplets-home').getByRole('button', { name: title }).click();
      };
      const outer = (id) => pane(id).frameLocator('iframe.napplet-frame');
      const inner = (id) => outer(id).frameLocator('iframe[sandbox="allow-scripts"]');
      const draft = inner('e').locator('#draft');
      const seconds = inner('a').locator('#hs[data-angle]');
      const checkClock = async () => {
        await seconds.waitFor({ state: 'attached' });
        const value = await seconds.getAttribute('data-angle');
        assert.match(value, /^\d+$/);
        await inner('a').locator(`#hs:not([data-angle="${value}"])`).waitFor();
      };

      await open('a', /^Clock/);
      await inner('a')
        .locator('#time')
        .filter({ hasText: /^\d\d:\d\d$/ })
        .waitFor();
      await open('e', /^Daily note/);
      await draft.fill(noteText);
      // The built-in debounces writes for 240 ms. Observe the committed draft
      // before testing layout moves rather than racing its storage timer.
      await draft.evaluate(async (_node, expected) => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if ((await window.napplet.storage.instance.getItem('draft')) === expected) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw Error('Daily note draft was not committed');
      }, noteText);
      await checkFaults();

      await pane('e').locator('.tab[data-view="global"]').click();
      await pane('e').locator('.tab[title="Daily note"]').click();
      const checkDraft = async () => {
        await draft.waitFor();
        await draft.evaluate((node, value) => {
          if (node.value === value) return;
          return new Promise((resolve, reject) => {
            const deadline = setTimeout(
              () => reject(new Error('Daily note draft did not restore')),
              5000,
            );
            const check = () => {
              if (node.value !== value) return requestAnimationFrame(check);
              clearTimeout(deadline);
              resolve();
            };
            check();
          });
        }, noteText);
        await checkFaults();
      };
      await checkDraft();
      await seconds.waitFor({ state: 'attached' });
      await outer('a')
        .locator('body')
        .evaluate((body) => void (body.dataset.moveProbe = 'original'));

      await add('b');
      await checkDraft();
      await seconds.waitFor({ state: 'attached' });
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

      await pane('e').locator('.zoom').first().click();
      await pane('e').and(page.locator('.pane.max')).waitFor();
      await checkDraft();
      await pane('e').locator('.zoom.on').click();
      await checkDraft();
      await checkClock();
      await checkFaults();
      console.log(`ok napplet layout ${preserveMoves ? 'with' : 'without'} moveBefore`);
    } finally {
      await ctx.close();
    }
  }
}
