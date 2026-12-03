import assert from 'node:assert/strict';

export async function assertFullPeriod(input) {
  const sizing = await input.evaluate((input) => {
    const css = getComputedStyle(input);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.font = `${css.fontSize} ${css.fontFamily}`;
    const spacing = [css.paddingLeft, css.paddingRight, css.borderLeftWidth, css.borderRightWidth]
      .map(Number.parseFloat)
      .reduce((left, right) => left + right, 0);
    return {
      available: input.getBoundingClientRect().width - spacing,
      text: canvas.measureText(input.value).width,
    };
  });
  assert(sizing.text <= sizing.available, JSON.stringify(sizing));
}

export async function checkJapanesePeriod(browser, base, route, seed, capture) {
  const context = await browser.newContext({
    timezoneId: 'Asia/Tokyo',
    locale: 'ja-JP',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  try {
    await route(context, base);
    await seed(context, 'light', true, 'ja');
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(base);
    const from = page.getByRole('textbox', { name: '開始日', exact: true });
    const to = page.getByRole('textbox', { name: '終了日', exact: true });
    const type = async (field, value) => {
      await field.fill(value);
      await field.press('Enter');
      assert.equal(await field.inputValue(), value);
      await assertFullPeriod(field);
    };
    await type(to, '2024/02/29');
    await type(from, '2024/02/29 14:05:30');
    await capture(page, '390-light-ja-field');
    await page.getByRole('button', { name: '日付と時刻を選ぶ', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: '日付と時刻を選ぶ', exact: true });
    assert.equal(await dialog.locator('.period-edge').textContent(), '開始');
    assert.deepEqual(await dialog.getByRole('columnheader').allTextContents(), [
      '日',
      '月',
      '火',
      '水',
      '木',
      '金',
      '土',
    ]);
    assert(await dialog.getByRole('switch', { name: '時刻を指定', exact: true }).isChecked());
    assert.equal(
      await dialog.getByRole('spinbutton', { name: '秒', exact: true }).inputValue(),
      '30',
    );
    await capture(page, '390-light-ja-time');
    console.log(`ok period ${browser.browserType().name()} 390 Japanese full date and time`);
  } finally {
    await context.close();
  }
}
