import assert from 'node:assert/strict';

async function copyLink(page) {
  await page.evaluate(() => {
    window.periodCopied = undefined;
  });
  await page.locator('.pane.cur').getByTitle('Tile menu', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click();
  await page.waitForFunction(() => typeof window.periodCopied === 'string');
  return new URL(await page.evaluate(() => window.periodCopied));
}

export async function checkPeriodLinks(
  browser,
  { base, route, seed, expectQuery, boundary },
  author,
) {
  const profile = async (timezoneId, initial) => {
    const context = await browser.newContext({
      timezoneId,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    await route(context, base);
    await seed(context, 'light', initial);
    return context;
  };
  const sender = await profile('America/New_York', true);
  const recipient = await profile('Asia/Tokyo', false);
  const from = (page) =>
    page.locator('.view:visible').getByRole('textbox', { name: 'From', exact: true });
  const to = (page) =>
    page.locator('.view:visible').getByRole('textbox', { name: 'To', exact: true });
  const type = async (field) => {
    await field.fill('2025/11/15 14:05:30');
    await field.press('Enter');
  };
  try {
    const send = await sender.newPage();
    const receive = await recipient.newPage();
    await send.goto(base);
    await expectQuery(send, Date.UTC(2025, 10, 15, 5), Date.UTC(2025, 10, 16, 5) - 1);
    const local = await copyLink(send);
    assert.equal(local.searchParams.get('from'), '2025-11-15');
    assert.equal(local.searchParams.get('to'), '2025-11-15');
    await receive.goto(base + local.pathname + local.search);
    await expectQuery(receive, Date.UTC(2025, 10, 14, 15), Date.UTC(2025, 10, 15, 15) - 1);
    assert.equal(await from(receive).inputValue(), '2025/11/15');
    assert.equal(await to(receive).inputValue(), '2025/11/15');

    await type(from(send));
    await type(to(send));
    const person = send.getByRole('textbox', { name: 'Add a name or an npub', exact: true });
    await person.fill(author);
    await person.press('Enter');
    await expectQuery(send, boundary * 1000, boundary * 1000 + 999);
    const instant = await copyLink(send);
    assert.equal(instant.searchParams.get('from'), String(boundary));
    assert.equal(instant.searchParams.get('to'), String(boundary));
    assert.deepEqual(instant.searchParams.getAll('author'), [author]);
    assert.equal(instant.searchParams.has('start') || instant.searchParams.has('end'), false);
    await receive.goto(base + instant.pathname + instant.search);
    await expectQuery(receive, boundary * 1000, boundary * 1000 + 999);
    await receive.waitForFunction(
      (expected) => window.periodQueries.at(-1)?.from?.includes(expected),
      author,
    );
    assert.equal(await from(receive).inputValue(), '2025/11/16 04:05:30');
    assert.equal(await to(receive).inputValue(), '2025/11/16 04:05:30');
    const recopy = await copyLink(receive);
    assert.equal(recopy.searchParams.get('from'), String(boundary));
    assert.equal(recopy.searchParams.get('to'), String(boundary));
    assert.deepEqual(recopy.searchParams.getAll('author'), [author]);
    console.log('ok period link New York to Tokyo');
  } finally {
    await recipient.close();
    await sender.close();
  }
}
