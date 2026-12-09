import assert from 'node:assert/strict';
import {
  chooseCustom,
  committedEvent,
  customLabel,
  emoji,
  openPost,
  openRunning,
  tabMenu,
} from './check-napplet-react-controls.mjs';

export async function checkPost({
  width,
  base,
  digest,
  sign,
  pubkey,
  key,
  add,
  events,
  eventually,
  context,
  openHome,
  signIn,
  card,
  shot,
}) {
  const reader = key();
  const author = key();
  const now = Math.floor(Date.now() / 1000);
  const name = `Revision fixture ${width}`;
  const revised = `${name} v2`;
  const identifier = 'post-fixture';
  const coordinate = `35129:${pubkey(author)}:${identifier}`;
  const set = `30030:${pubkey(author)}:${identifier}`;
  const manifest = (title, version, age) =>
    sign(author, {
      kind: 35129,
      created_at: now - age,
      content: 'A compact signed tool for this fixture.',
      tags: [
        ['d', identifier],
        ['title', title],
        ['x', digest],
        ['version', version],
        ['server', 'https://blossom.fixture.example'],
      ],
    });
  const v1 = manifest(name, '1.0', 60);
  const v2 = manifest(revised, '2.0', 10);
  const profile = (who, name) =>
    sign(who, {
      kind: 0,
      created_at: now - 65,
      content: JSON.stringify({ name }),
      tags: [],
    });
  [
    v1,
    profile(author, 'Fixture Author'),
    profile(reader, 'Fixture Reader'),
    sign(reader, { kind: 3, created_at: now - 65, content: '', tags: [['p', pubkey(author)]] }),
    sign(reader, { kind: 10030, created_at: now - 65, content: '', tags: [['a', set]] }),
    sign(author, {
      kind: 30030,
      created_at: now - 65,
      content: '',
      tags: [
        ['d', identifier],
        ['title', 'Fixture set'],
        ['emoji', emoji.code, emoji.url],
      ],
    }),
  ].forEach(add);

  const ctx = await context(width, reader);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  const active = (p) => p.locator('.pane.cur .tab.active');
  const activeId = (p) => active(p).getAttribute('data-view');
  const tabs = (p) => p.locator('.pane.cur .tab');
  const selectTab = (p, id) => p.locator(`.tab[data-view="${id}"]`).click();
  const note = (p, event) => p.locator(`.note[data-note="${event.id}"]:visible`);
  async function detail(p, event, title, version, japanese = false) {
    const count = await tabs(p).count();
    await (await tabMenu(p, japanese))(japanese ? 'この投稿を開く' : 'Open this post').click();
    const row = note(p, event);
    await row.locator('.napplet-post').waitFor();
    assert.equal(await row.locator('.napplet-post b').innerText(), title);
    assert.equal(
      await row.locator('.napplet-post .clip').innerText(),
      `${japanese ? 'バージョン' : 'Version'} ${version}`,
    );
    await row.locator('button.a-reply').waitFor();
    await p.locator('.tskel:visible').first().waitFor({ state: 'hidden' });
    assert.equal(await tabs(p).count(), count + 1);
    return row;
  }

  await signIn(page);
  await openHome(page);
  await openRunning(page, card(page, name));
  const running = await activeId(page);
  await tabMenu(page);
  await shot(page, `${width}-light-menu`);
  await page.keyboard.press('Escape');
  const first = await detail(page, v1, name, '1.0');
  const firstTab = await activeId(page);
  const picker = first.locator('button.a-smile');
  if (await picker.isVisible()) await picker.click();
  else {
    await first.locator('button.a-more').click();
    await page.getByRole('menuitem', { name: 'React with an emoji' }).click();
  }
  await chooseCustom(page, set);
  const reactions = () => events().filter((e) => e.kind === 7 && e.pubkey === pubkey(reader));
  const reaction = await eventually(() => reactions()[0], 'picked reaction publication');
  assert.equal(reaction.content, customLabel);
  for (const [k, v] of [
    ['a', coordinate],
    ['e', v1.id],
    ['p', v1.pubkey],
    ['k', '35129'],
  ])
    assert.ok(
      reaction.tags.some((tag) => tag[0] === k && tag[1] === v),
      `missing ${k}`,
    );
  assert.deepEqual(
    reaction.tags.find((tag) => tag[0] === 'emoji'),
    ['emoji', emoji.code, emoji.url, set],
  );
  await committedEvent(page, reaction.id);
  await first.locator('.rchip.on').waitFor();
  await first.locator('.rchip.on img').evaluate((img) => img.decode());
  await shot(page, `${width}-light-post`);
  const count = await tabs(page).count();
  await first.getByRole('button', { name: 'Open napplet' }).click();
  await eventually(async () => (await activeId(page)) === running, 'focus existing running tab');
  assert.equal(await tabs(page).count(), count);
  await openHome(page);
  await card(page, name).locator('.rchip.on').waitFor();

  add(v2);
  await card(page, revised).waitFor();
  await openRunning(page, card(page, revised));
  assert.equal(await activeId(page), running);
  await openHome(page);
  await openPost(card(page, revised));
  const second = note(page, v2);
  assert.equal(await second.locator('.napplet-post .clip').innerText(), 'Version 2.0');
  await second.locator('.rchip.on').waitFor();
  const secondTab = await activeId(page);
  await selectTab(page, running);
  const old = await detail(page, v1, name, '1.0');
  await old.locator('.rchip.on').waitFor();
  await selectTab(page, firstTab);
  await first.locator('.napplet-post').waitFor();
  await selectTab(page, secondTab);
  await second.locator('.napplet-post').waitFor();
  assert.equal(reactions().length, 1);

  // The bundled Clock runs without this relay retaining its signed manifest.
  // Its verified manifest supplies the exact thread even without a relay copy.
  await openHome(page);
  await openRunning(page, card(page, 'Clock'), '#time');
  const clockMenu = await tabMenu(page);
  await clockMenu('Open this post').click();
  await page
    .locator('.view[data-kind="thread"]:visible .napplet-post b')
    .getByText('Clock', { exact: true })
    .waitFor();

  if (width === 390) {
    for (const [theme, locale, suffix] of [
      ['dark', 'en-US', 'dark'],
      ['light', 'ja-JP', 'ja'],
    ]) {
      const extra = await context(width, reader, theme, locale);
      const p = await extra.newPage();
      await signIn(p);
      await openHome(p);
      await openRunning(p, card(p, revised));
      const japanese = locale === 'ja-JP';
      await tabMenu(p, japanese);
      await shot(p, `390-${suffix}-menu`);
      await p.keyboard.press('Escape');
      const row = await detail(p, v2, revised, '2.0', japanese);
      await row.locator('.rchip.on').waitFor();
      await row.locator('.rchip.on img').evaluate((img) => img.decode());
      await shot(p, `390-${suffix}-post`);
      await extra.close();
    }
  }
  const local = await context(width, null);
  const localPage = await local.newPage();
  await localPage.addInitScript(() => {
    if (location.protocol !== 'http:') return;
    const tile = { type: 'pane', id: 'local', tabs: ['napplet'], active: 'napplet' };
    localStorage.setItem('lkjstr:layout:guest', JSON.stringify(tile));
    localStorage.setItem(
      'lkjstr:view:guest1:napplet',
      JSON.stringify({ id: 'retired-local-tool' }),
    );
  });
  await localPage.goto(base);
  await localPage
    .getByText('This napplet was added on this device and is no longer supported.', { exact: true })
    .waitFor();
  await localPage.locator('.pane.cur').getByTitle('Tile menu', { exact: true }).click();
  assert.equal(
    await localPage.getByRole('menuitem', { name: 'Open this post', exact: true }).count(),
    0,
  );
  await local.close();
  await ctx.close();
  console.log('ok', width, 'exact revisions, shared reactions and existing-tab focus', base);
}
