import assert from 'node:assert/strict';
import { extension, inputKey, local } from './smoke-nsec-fixture.mjs';
import { login } from './smoke-visitors.mjs';

/** Brings the Login tab forward: the bar's Sign in when signed out, the account menu's Add account when not. */
export async function openLogin(page) {
  if (await page.locator(login).count()) return;
  if (await page.locator('.acct.out').count())
    return void (await page.locator('.acct.out').click());
  await page.locator('.acct').click();
  await page.locator('.menu button', { hasText: /^(Add account|アカウントを追加)$/ }).click();
}

export async function importKey(page, value) {
  await openLogin(page);
  const field = page.locator(`${login} [name="lava89-key"]`);
  await field.fill(value);
  await field.press('Enter');
}

export async function useExtension(page) {
  await openLogin(page);
  await page.locator(`${login} [data-f="extension"]`).click();
}

export async function checkReplacement({ page, row, words, bunkerUrl, mode, save, step }) {
  const box = row.locator('.aask-replace');
  const cancel = box.locator('[data-f="cancel"]');
  const replace = box.locator('[data-f="replace"]');
  const ack = box.locator('[data-f="remove-ack"]');
  const count = words['account.replace.wait'].replace('{seconds}', '5');
  // Signing in is the Login tab's; the replacement box it raises is on this account's card in Accounts.
  const signIn = () => (mode === 'extension' ? useExtension(page) : importKey(page, bunkerUrl));
  const extensionKey = (pubkey) =>
    page.evaluate((key) => {
      globalThis.nostr.getPublicKey = async () => key;
    }, pubkey);
  if (mode === 'extension') await extensionKey(local.pubkey);
  const localSigner = row.getByText(words['account.signer.local'], { exact: true });
  try {
    step('offer');
    await signIn();
    await box
      .getByText(words['account.replace.title'].replace('{name}', 'Aoi'), { exact: true })
      .waitFor();
    assert.equal(await cancel.evaluate((el) => el === document.activeElement), true);
    assert.equal(await replace.innerText(), count);
    assert.equal(await replace.isDisabled(), true);
    assert.equal(await ack.isChecked(), false);
    assert.equal(
      await box.getByText(words['account.remove.local.drafts'], { exact: true }).count(),
      0,
    );
    await save?.(`${mode}-opened`);
    step('cancel and reopen');
    await ack.check();
    assert.equal(await replace.isDisabled(), true);
    await cancel.click();
    await box.waitFor({ state: 'detached' });
    await localSigner.waitFor();
    await signIn();
    await box.waitFor();
    assert.equal(await replace.innerText(), count);
    assert.equal(await ack.isChecked(), false);
    step('back up during the wait');
    await ack.check();
    await box.locator('[data-f="backup"]').click();
    await box.locator('[data-f="replace"]:enabled').waitFor();
    await row.locator('.kbox [data-f="done"]').click();
    assert.equal(await ack.isChecked(), true);
    assert.equal(await replace.isEnabled(), true);
    await save?.(`${mode}-enabled`);
    step('confirm and restore the fixture key');
    await replace.click();
    await row
      .getByText(words[`account.signer.${mode === 'extension' ? 'extension' : 'remote'}`], {
        exact: true,
      })
      .waitFor();
    assert.equal(await row.locator('[data-f="backup"]').count(), 0);
    await importKey(page, inputKey);
    // No replacement to answer this time, so Login stays in front; come back to the card.
    await page.locator('.acct').click();
    await page.getByRole('menuitem', { name: words['view.account'], exact: true }).click();
    await localSigner.waitFor();
  } finally {
    if (mode === 'extension') await extensionKey(extension.pubkey);
  }
}
