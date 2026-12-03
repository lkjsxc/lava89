import assert from 'node:assert/strict';
import { emojiCell } from './smoke-emoji-collision-real.mjs';

export const emoji = {
  code: 'fixture_sun',
  url: 'https://emoji.fixture.example/sun.svg',
  image:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#ffc347"/><circle cx="11" cy="14" r="2" fill="#63391a"/><circle cx="21" cy="14" r="2" fill="#63391a"/><path d="M11 20q5 5 10 0" fill="none" stroke="#63391a" stroke-width="2"/></svg>',
};
export const customLabel = `:${emoji.code}:`;
export const dialog = (page) => page.locator('dialog.napplet-about[open]');
export const closeAbout = (page) => dialog(page).getByRole('button', { name: 'Close' }).click();
export const cardAbout = (card) => card.getByRole('button', { name: 'About', exact: true }).click();

export async function openRunning(page, card, content = 'body') {
  await card.locator('.btn.primary').click();
  await page
    .frameLocator('.napplet-view:visible iframe.napplet-frame')
    .frameLocator('iframe[sandbox="allow-scripts"]')
    .locator(content)
    .waitFor();
}

export async function tabMenu(page, japanese = false) {
  const pane = page.locator('.pane.cur').filter({ has: page.locator('.napplet-view:visible') });
  const menu = page.locator('.menu[role="menu"]:visible');
  await pane.getByTitle(japanese ? 'タイルのメニュー' : 'Tile menu', { exact: true }).click();
  await menu.waitFor();
  const labels = await menu.getByRole('menuitem').allTextContents();
  assert.ok(!labels.some((label) => ['Like', 'Remove like', 'React...'].includes(label)));
  if (!japanese) {
    assert.ok(labels.includes('Open as post'), JSON.stringify(labels));
    assert.ok(labels.includes('About') && labels.includes('Save') && labels.includes('Copy link'));
  }
  return (name) => menu.getByRole('menuitem', { name, exact: true });
}

export async function chooseCustom(page, set) {
  await emojiCell(page, set, emoji.code, emoji.url).click();
}

export async function decodedEmoji(button) {
  await button.locator(`img[src="${emoji.url}"]`).evaluate((image) => image.decode());
}

export async function chooseQuickCustom(page, quick, set) {
  await quick.click({ button: 'right' });
  await chooseCustom(page, set);
  await decodedEmoji(quick);
}

export async function guestChecks({ page, width, card, openHome, shot }) {
  const clock = card(page, 'Clock');
  const account = page.locator('.view[data-kind="account"]:visible [data-f="extension"]');
  async function signInOffer(layer, shotName) {
    const offer = layer.locator('.toast').filter({ hasText: 'Sign in to do this' });
    const signIn = offer.getByRole('button', { name: 'Sign in', exact: true });
    await signIn.waitFor();
    await shot(page, `${width}-signed-out-${shotName}`);
    await signIn.click();
    await account.waitFor();
  }
  await openHome(page);
  await clock.locator('.napplet-quick').click({ force: true });
  await signInOffer(page, 'card');
  await openHome(page);
  await cardAbout(clock);
  await dialog(page).locator('.napplet-quick').click({ force: true });
  await signInOffer(dialog(page), 'about');
  await openHome(page);
  await openRunning(page, clock, '#time');
  await (await tabMenu(page))('About').click();
  await dialog(page).locator('.napplet-quick').click({ force: true });
  await signInOffer(dialog(page), 'menu');
}

export async function committedEvent(page, id) {
  await page.waitForFunction(
    (id) =>
      new Promise((resolve) => {
        const open = indexedDB.open('lkjstr-wasm');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('events');
          const read = tx.objectStore('events').getKey(id);
          tx.oncomplete = () => resolve(read.result === id);
          tx.onerror = tx.onabort = () => resolve(false);
          db.close();
        };
      }),
    id,
  );
}
