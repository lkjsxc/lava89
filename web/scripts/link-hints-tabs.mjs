import assert from 'node:assert/strict';
import { activateHint } from './link-hints-fixture.mjs';

const pick = (page, tab) => page.locator(`.tab[data-view="${tab}"] > .tab-pick`);

async function drag(page, from, x, y) {
  const box = await from.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();
}

export async function checkTabControls(page, show, exerciseDrag) {
  const docs = pick(page, 'docs');
  const compose = pick(page, 'compose');
  assert.deepEqual(
    await docs.evaluate((el) => [
      el.localName,
      el.getAttribute('role'),
      el.closest('[role="tablist"]')?.getAttribute('role'),
      el.nextElementSibling?.matches('button.x'),
      !!el.querySelector('button'),
    ]),
    ['button', 'tab', 'tablist', true, false],
  );
  await compose.press('Space');
  await page.locator('.pane.cur[data-pane="a"] .view[data-kind="compose"]:focus-within').waitFor();
  assert.equal(await compose.getAttribute('aria-selected'), 'true');
  assert.equal(await docs.getAttribute('aria-selected'), 'false');
  await docs.press('Enter');
  await page.locator('.pane.cur[data-pane="a"] .view[data-kind="docs"]:focus').waitFor();
  assert.equal(await docs.getAttribute('aria-selected'), 'true');

  const pane = page.locator('[data-pane="b"]');
  const focus = pane.getByRole('button', { name: 'Select this tile', exact: true });
  const view = pane.locator('.view[data-kind="global"]');
  assert.equal(await view.getAttribute('tabindex'), '-1');
  assert.equal(
    await focus.evaluate((el) => el.previousElementSibling?.matches('[role="tablist"]')),
    true,
  );
  await show(page);
  await activateHint(focus);
  await page.locator('.pane.cur[data-pane="b"] .view[data-kind="global"]:focus').waitFor();
  const selected = view.locator('.note.sel');
  await page.keyboard.press('j');
  const first = await selected.getAttribute('data-note');
  assert.ok(first);
  await page.keyboard.press('j');
  assert.notEqual(await selected.getAttribute('data-note'), first);
  await page.keyboard.press('k');
  assert.equal(await selected.getAttribute('data-note'), first);

  // Narrow tabs show the close button on the front one only.
  const composeTab = page.locator('.tab[data-view="compose"]');
  await composeTab.click();
  await composeTab.locator('> button.x').click();
  await compose.waitFor({ state: 'detached' });
  if (!exerciseDrag) return;

  const global = pick(page, 'global');
  const lead = await global.boundingBox();
  assert.ok(lead);
  await drag(page, docs, lead.x + 4, lead.y + lead.height / 2);
  assert.deepEqual(
    await page
      .locator('[data-pane="a"] .tab')
      .evaluateAll((tabs) => tabs.map((tab) => tab.dataset.view)),
    ['docs', 'global'],
  );
  const target = await pane.boundingBox();
  assert.ok(target);
  await drag(page, docs, target.x + target.width - 16, target.y + target.height / 2);
  assert.equal(await page.locator('.pane').count(), 4);
  const split = await docs.evaluate((el) => el.closest('.pane')?.dataset.pane);
  assert.ok(split && split !== 'a' && split !== 'b');
  await docs.click({ button: 'middle' });
  await docs.waitFor({ state: 'detached' });
}
