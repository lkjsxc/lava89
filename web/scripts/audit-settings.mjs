export async function auditSettings({ page, find, fact, view, real }) {
  await find('Settings', 'settings');
  const settings = view('settings');
  await settings.getByLabel('Tab width', { exact: true }).fill('125');
  await settings.getByLabel('Tab width', { exact: true }).press('Tab');
  // One width for every tab of a bar; on a phone a full bar narrows its own tabs alike. A narrow tile's marks share
  // one width too; the tab in front alone is wider by its close button.
  const bars = await page
    .locator('.tabrow')
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.querySelectorAll(row.closest('.marks') ? '.tab:not(.active)' : '.tab')].map(
          (e) => e.getBoundingClientRect().width,
        ),
      ),
    );
  await fact(
    21,
    'fixed-width',
    bars.every((sizes) => sizes.every((w) => w > 0 && Math.abs(w - sizes[0]) < 2)) &&
      bars.some((sizes) => sizes.length > 1),
  );
  const clientTag = settings.locator('[data-entry="clientTag"]').getByRole('checkbox');
  await fact(32, 'client-tag-switch', await clientTag.isChecked());
  await clientTag.uncheck();
  await clientTag.check();
  if (real) {
    await settings.locator('.srow .avb').first().click();
    await view('profile').locator('.profile').waitFor();
    await fact(24, 'muted-avatar-profile', true);
    await find('Settings', 'settings');
  }
  await settings.locator('[data-entry="set.servers"]').scrollIntoViewIfNeeded();
  await fact(
    36,
    'settings-list-width',
    await settings
      .locator('.sbox')
      .first()
      .evaluate((e) => e.clientWidth >= e.parentElement.clientWidth - 32),
  );
  await auditMediaChoices(settings.locator('[data-entry="set.servers"]'), fact, real);
  await settings.evaluate((e) => {
    e.scrollTop = e.scrollHeight;
  });
  await fact(
    19,
    'settings-search-scrolls',
    await settings.evaluate(
      (e) =>
        e.querySelector('.ssearch').getBoundingClientRect().bottom < e.getBoundingClientRect().top,
    ),
  );
}

async function auditMediaChoices(servers, fact, real) {
  const rows = servers.locator('.slist > .srow');
  const offers = servers.locator('.soffers button:visible');
  await rows.first().waitFor();
  const firstServer = await rows.first().getAttribute('data-key');
  await fact(
    33,
    'blossom-default',
    real
      ? firstServer === 'https://blossom.primal.net'
      : (await servers.innerText()).includes('blossom.primal.net'),
  );

  // Real defaults already include every preset. Remove two from the loopback
  // account's list to make the offer path reachable, then restore their order.
  const removed = real
    ? (await rows.evaluateAll((nodes) => nodes.map((e) => e.dataset.key))).slice(-2)
    : [];
  const row = (url) => rows.and(servers.locator(`[data-key="${url}"]`));
  const offer = (url) => offers.and(servers.locator(`[data-server="${url}"]`));
  for (const url of removed) {
    await row(url).locator('[data-f="remove"]').click();
    await row(url).waitFor({ state: 'detached' });
  }
  await fact(
    9,
    'media-choices',
    (await offers.count()) >= 2 &&
      (await Promise.all(removed.map((url) => offer(url).isVisible()))).every(Boolean),
  );
  for (const url of removed) {
    await offer(url).click();
    await row(url).waitFor();
  }
}
