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
      const add = (id) => pane(id).getByTitle('New tab', { exact: true }).click();
      const open = async (id, title) => {
        await add(id);
        await pane(id).locator('.launcher').getByRole('button', { name: title }).click();
      };
      const outer = (id) => pane(id).frameLocator('iframe.napplet-frame');
      const inner = (id) => outer(id).frameLocator('iframe[sandbox="allow-scripts"]');
      const draft = inner('e').locator('#draft');
      const meter = inner('a').locator('#meter span');
      const checkClock = async () => {
        await meter.waitFor({ state: 'attached' });
        const style = await meter.getAttribute('style');
        assert.match(style, /scaleX/);
        await inner('a')
          .locator(`#meter span:not([style=${JSON.stringify(style)}])`)
          .waitFor({ state: 'attached' });
      };

      await open('a', /^Clock/);
      await inner('a')
        .locator('#time')
        .filter({ hasText: /^\d\d:\d\d$/ })
        .waitFor();
      await open('e', /^Daily note/);
      await draft.fill(noteText);
      assert.equal(
        await draft.evaluate(() => window.napplet.storage.instance.getItem('draft')),
        noteText,
      );
      await checkFaults();

      await pane('e').locator('.tab[data-view="global"]').click();
      await pane('e').getByTitle('Daily note', { exact: true }).click();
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
      await meter.waitFor({ state: 'attached' });
      await outer('a')
        .locator('body')
        .evaluate((body) => void (body.dataset.moveProbe = 'original'));

      await add('b');
      await checkDraft();
      await meter.waitFor({ state: 'attached' });
      assert.equal(
        await outer('a').locator('body').getAttribute('data-move-probe'),
        preserveMoves ? 'original' : null,
      );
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
