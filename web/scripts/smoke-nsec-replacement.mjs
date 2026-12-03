import assert from 'node:assert/strict';
import { extension, inputKey, local } from './smoke-nsec-fixture.mjs';
import { accounts } from './smoke-visitors.mjs';

export async function importKey(page, value) {
  const field = page.locator(`${accounts} [name="lava89-key"]`);
  await field.fill(value);
  await field.press('Enter');
}

export async function checkReplacement({ page, view, row, words, bunkerUrl, mode, save, step }) {
  const box = row.locator('.aask-replace');
  const cancel = box.locator('[data-f="cancel"]');
  const replace = box.locator('[data-f="replace"]');
  const ack = box.locator('[data-f="remove-ack"]');
  const count = words['account.replace.wait'].replace('{seconds}', '5');
  const signIn = () =>
    mode === 'extension'
      ? view.locator('[data-f="extension"]').click()
      : importKey(page, bunkerUrl);
  const useExtension = (pubkey) =>
    page.evaluate((key) => {
      globalThis.nostr.getPublicKey = async () => key;
    }, pubkey);
  if (mode === 'extension') await useExtension(local.pubkey);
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
    await localSigner.waitFor();
  } finally {
    if (mode === 'extension') await useExtension(extension.pubkey);
  }
}
