import { profileKindLabels, readProfileKindLabels } from './smoke-profile-kinds.ts';

/** A phone starts without a tab's first row; its tile's menu brings it (owner Post 438297). */
async function showRow(page, view, row) {
  if (await page.locator(`${view} ${row}`).count()) return;
  await page
    .locator(`.pane:has(${view.replace(':visible', '')}):not(.min) .strip > .icon`)
    .first()
    .click();
  await page.getByRole('menuitem', { name: /^(Show filter row|絞り込みの行を表示)$/ }).click();
}

export async function auditReading({ page, find, fact, view, peopleToken, message }) {
  await find('Global', 'global');
  const global = view('global');
  await global.locator('.note').first().waitFor();
  await global.evaluate((e) => {
    e.scrollTop = 0;
  });
  await showRow(page, '.view[data-kind="global"]:visible', '.rbar');
  await global.locator('.rtoggle').click();
  await fact(
    14,
    'query-syntax',
    (await global.locator('.rbar input').getAttribute('placeholder')).includes('from:') &&
      (await global.locator('.rbar input').getAttribute('title')).includes('"'),
  );
  await global.locator('.rbar input').fill(`"${message}" -Continuity`);
  await global.locator('.note').filter({ hasText: message }).waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll('.view[data-kind="global"] .note').length === 1,
  );
  await fact(14, 'query-works', (await global.locator('.note').count()) === 1);
  await global.locator('.rclear').click();
  await global.locator('.rtoggle').click();
  // From the clock: with fixed years the fixture's fresh posts fell outside the period from 2027-01-02.
  const year = new Date().getFullYear();
  await global.getByLabel('From', { exact: true }).fill('2023/01/01');
  await global.getByLabel('From', { exact: true }).press('Tab');
  await global.getByLabel('To', { exact: true }).fill(`${year + 1}/01/01`);
  await global.getByLabel('To', { exact: true }).press('Tab');
  await fact(4, 'two-days', (await global.locator('.pdays input').count()) === 2);
  await global.getByLabel('From', { exact: true }).fill(`${year + 3}/01/01`);
  await global.getByLabel('From', { exact: true }).press('Tab');
  await global.getByLabel('To', { exact: true }).fill(`${year + 4}/01/01`);
  await global.getByLabel('To', { exact: true }).press('Tab');
  await page.waitForFunction(() => !document.querySelector('.view[data-kind="global"] .note'));
  await fact(4, 'period-narrows', (await global.locator('.note').count()) === 0);
  await global.getByLabel('From', { exact: true }).fill('2023/01/01');
  await global.getByLabel('From', { exact: true }).press('Tab');
  await global.getByLabel('To', { exact: true }).fill(`${year + 1}/01/01`);
  await global.getByLabel('To', { exact: true }).press('Tab');
  await global.locator('.note').first().waitFor();

  await global.locator('.padd').fill(peopleToken);
  await global.locator('.padd').press('Enter');
  await global.locator('.note').filter({ hasText: message }).waitFor();
  await fact(18, 'people-allow-list', (await global.locator('.ppeople .chip').count()) === 1);
  await global.locator('.rclear').click();
  await global.locator('.rtoggle').click();
  await global
    .locator('.rpanel .prow')
    .last()
    .getByRole('button', { name: 'Show', exact: true })
    .click();
  await global.locator('.notif').first().waitFor();
  await fact(
    34,
    'timeline-notifications',
    (await global
      .locator('.rpanel .prow')
      .last()
      .getByRole('button', { name: 'Show', exact: true })
      .getAttribute('aria-pressed')) === 'true',
  );
  // Notifications flowing in narrow nothing, so Clear does not take them back: the row's own Hide does.
  await global
    .locator('.rpanel .prow')
    .last()
    .getByRole('button', { name: 'Hide', exact: true })
    .click();
  // The Worker can replace the leading row after the filter changes.
  const note = global.locator('.note').filter({ hasText: message }).first();
  const actionRow = await page.waitForFunction((text) => {
    const feed = [...document.querySelectorAll('.view[data-kind="global"]')].find(
      (view) => view.clientHeight > 0,
    );
    const row = [...(feed?.querySelectorAll('.note') ?? [])].find((e) =>
      e.textContent.includes(text),
    );
    if (!row) return null;
    const buttons = row.querySelectorAll(':scope > .nrow > .nmain > .acts > button');
    const measured = [...buttons].flatMap((button) => {
      const { width, y } = button.getBoundingClientRect();
      return width ? [{ name: button.className, y }] : [];
    });
    return measured.length ? measured : null;
  }, message);
  const actions = await actionRow.jsonValue();
  await actionRow.dispose();
  await fact(
    12,
    'action-order',
    /reply/.test(actions[0]?.name) &&
      /repost/.test(actions[1]?.name) &&
      /heart/.test(actions[2]?.name) &&
      actions.every((a) => Math.abs(a.y - actions[0].y) < 2),
  );
  // The Worker can replace the first note between Playwright calls. Measure
  // the current note and its feed in the same frame once both are present.
  const geometry = await page.waitForFunction(() => {
    const feed = [...document.querySelectorAll('.view[data-kind="global"]')].find(
      (view) => view.clientHeight > 0,
    );
    const note = feed?.querySelector('.note');
    if (!note?.isConnected) return null;
    const style = getComputedStyle(feed);
    const width = feed.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { difference: Math.abs(note.getBoundingClientRect().width - width) };
  });
  await fact(36, 'full-width', (await geometry.jsonValue()).difference < 2);
  await geometry.dispose();
  await page.waitForFunction(() => {
    const feed = [...document.querySelectorAll('.view[data-kind="global"]')].find(
      (view) => view.clientHeight > 0,
    );
    const bar = feed?.querySelector('.fbar');
    if (!bar || !feed.clientHeight) return false;
    const distance = bar.getBoundingClientRect().bottom - feed.getBoundingClientRect().top;
    return feed.scrollHeight - feed.clientHeight > distance + feed.scrollTop;
  });
  await global.evaluate((e) => {
    e.scrollTop = 500;
  });
  await fact(
    22,
    'filter-scrolls',
    await global.evaluate(
      (e) =>
        e.querySelector('.fbar').getBoundingClientRect().bottom < e.getBoundingClientRect().top,
    ),
  );
  await global.evaluate((e) => {
    e.scrollTop = 0;
  });
  await note.locator('.avb').click();
  await view('profile').locator('.profile').waitFor();
  await fact(24, 'avatar-profile', await view('profile').locator('.profile').isVisible());
  await fact(
    26,
    'profile-kinds',
    (await readProfileKindLabels(view('profile'))).join(',') === profileKindLabels,
  );
  for (const name of ['Replies', 'Reposts', 'Reactions', 'Media', 'Posts']) {
    await view('profile').getByRole('tab', { name, exact: true }).click();
    await page.waitForTimeout(150);
  }
  await page.locator('.acct').click();
  await fact(
    17,
    'account-menu',
    !(await page.locator('.menu').innerText()).includes('Shortcuts') &&
      !(await page.locator('.menu').innerText()).includes('Settings'),
  );
  await page.locator('.menu button').first().click();
  await view('profile').locator('.profile').waitFor();
  await fact(8, 'own-profile', await view('profile').locator('.profile').isVisible());
  await find('Notifications', 'notifications');
  const news = view('notifications');
  await news.locator('.notif').first().waitFor();
  await showRow(page, '.view[data-kind="notifications"]:visible', '.ntypes');
  await news.locator('.ntypes').waitFor();
  await fact(
    2,
    'notification-inside',
    await news.evaluate((e) => {
      const bar = e.querySelector('.ntypes');
      return bar && getComputedStyle(bar).position !== 'fixed' && e.contains(bar);
    }),
  );
  // Keep the scroll check meaningful with the shorter notification fixture list.
  const viewport = page.viewportSize();
  if (viewport) await page.setViewportSize({ ...viewport, height: Math.min(viewport.height, 480) });
  await news.evaluate((e) => {
    e.scrollTop = 500;
  });
  await fact(
    23,
    'notification-scrolls',
    await news.evaluate(
      (e) =>
        e.querySelector('.ntypes').getBoundingClientRect().bottom < e.getBoundingClientRect().top,
    ),
  );
  await news.evaluate((e) => {
    e.scrollTop = 0;
  });
  if (viewport) await page.setViewportSize(viewport);
  // A profile zap opens the zapper and an article zap the article; the margin press is checked on a note.
  const notice = news.locator('.notif:has(.nsrc):not(:has(.acard))').first();
  if (await notice.count()) {
    const b = await notice.boundingBox();
    // Keep the blank-margin press clear of the tile divider's extended pointer target.
    await notice.click({ position: { x: 8, y: b.height - 4 } });
    await fact(25, 'notification-margin', await view('thread').isVisible());
  } else await fact(25, 'notification-margin', false);
}
