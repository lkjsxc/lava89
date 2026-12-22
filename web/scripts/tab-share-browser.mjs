import assert from 'node:assert/strict';
import { join } from 'node:path';

export function tabShareBrowser({
  browser,
  base,
  relay,
  other,
  threadId,
  channelId,
  npub,
  capture,
}) {
  const pane = (tabs) => ({ type: 'pane', id: 'test', tabs, active: tabs[0] });
  const ownKinds = [
    'notifications',
    'messages',
    'wallet',
    'settings',
    'account',
    'compose',
    'write',
    'bookmarks',
    'activity',
    'old-messages',
    'profile-edit',
    'articles',
    'media',
    'stats',
    'docs',
    'emojis',
    'channels',
    'napplets',
    'live',
    'badges',
    'calendar',
    'check',
    'follow-care',
    'follow-packs',
    'my-activity',
    'trending',
    'zaps',
  ];
  const unsupportedKinds = ['message', 'old-message', 'zap'];
  const kinds = ['global', 'home', 'their-home', 'hashtag', 'search', 'relay'];
  const multi = {
    replies: false,
    reposts: false,
    media: 'none',
    people: [npub(other)],
    start: '2024-02-29',
    end: 1893456000,
  };
  const variants = [{}, { reposts: false }, multi];
  const cases = kinds.flatMap((kind) =>
    variants.map((filter, i) => ({
      kind,
      id: i ? `${kind}~${i + 1}` : kind,
      variant: i,
      state: {
        ...(kind === 'their-home' ? { pubkey: other } : {}),
        ...(kind === 'hashtag' ? { tag: 'nostr' } : {}),
        ...(kind === 'relay' ? { relay: `${relay}/` } : {}),
        ...(kind === 'search' ? { text: 'nostr' } : {}),
        ...(i
          ? {
              filter: {
                ...filter,
                open: true,
                ...(i === 2 && kind !== 'search' ? { text: 'nostr' } : {}),
              },
            }
          : {}),
      },
    })),
  );
  cases.push(
    { kind: 'their-home', id: 'their-home~4', state: { ref: npub(other) } },
    { kind: 'thread', id: 'thread', state: { id: threadId } },
    { kind: 'profile', id: 'profile', state: { pubkey: other, show: 'replies' } },
    { kind: 'following', id: 'following', state: { pubkey: other } },
    { kind: 'followers', id: 'followers', state: { pubkey: other } },
    { kind: 'channel', id: 'channel', state: { id: channelId } },
    { kind: 'napplet', id: 'napplet', state: { id: 'clock' } },
    { kind: 'stats', id: 'stats~2', state: { page: 'relays' } },
  );
  const shot = async (page, file) => {
    if (!capture) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, `${file}.png`) });
  };
  async function profile(width, theme, account, sender = false) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'en-US',
      colorScheme: theme,
      isMobile: width === 390,
      hasTouch: width === 390,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    await context.route('**/*', (route) => {
      const url = route.request().url();
      return url.startsWith(`${base}/`) || url.startsWith(relay.replace('ws:', 'http:'))
        ? route.continue()
        : route.abort();
    });
    await context.routeWebSocket('**/*', (socket) => {
      if (socket.url().startsWith(relay)) socket.connectToServer();
      else socket.close();
    });
    const seed = sender
      ? [...cases, ...ownKinds.map((id) => ({ id, state: { shareTestPrivate: 'not-portable' } }))]
      : [];
    await context.addInitScript(
      ({ account, seed, sender, relay, theme, main, guest }) => {
        if (window !== window.top || sessionStorage.getItem('share-seeded')) return;
        sessionStorage.setItem('share-seeded', '1');
        const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        put('migration', 'owner-audit-1');
        put('layout:guest', guest);
        put('layout:main', main);
        put('settings', { language: 'en', theme, relaySync: false, showFilters: true });
        const relays = [{ url: `${relay}/`, read: true, write: false, search: true }];
        put('relays:', relays);
        if (account) put(`relays:${account}`, relays);
        if (sender) {
          for (const { id, state } of seed) put(`view:main1:${id}`, state);
          // Deliberately retained local state must not enter a shared URL.
          put('view:main1:global', { pos: { key: 'not-portable', offset: 12 }, title: 'Global' });
        }
      },
      {
        account,
        seed,
        sender,
        relay,
        theme,
        main: pane(
          sender ? [...cases.map(({ id }) => id), ...ownKinds, ...unsupportedKinds] : ['docs'],
        ),
        guest: pane(account ? ['login'] : ['docs']),
      },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    if (account) {
      const field = page.locator('.view[data-kind="login"]:visible input[type="password"]').first();
      await field.fill(npub(account));
      await field.press('Enter');
      await page.locator('.acct .ro').waitFor();
      await page.locator(`.view[data-kind="${sender ? 'global' : 'docs'}"]:visible`).waitFor();
      await page.waitForFunction(
        (account) => JSON.parse(localStorage.getItem('lkjstr:account')) === account,
        account,
      );
    } else await page.locator('.acct.out').waitFor();
    return { context, page, errors };
  }
  const tabs = (page) =>
    page.locator('.tab[data-view]').evaluateAll((nodes) => nodes.map((node) => node.dataset.view));
  const active = (page) => page.locator('.tab.active[data-view]');
  const menu = (page) => page.locator('.menu');
  async function showMenu(page, id) {
    await page.locator(`.tab[data-view="${id}"]`).click();
    await page.locator('.pane.cur').getByTitle('Tile menu', { exact: true }).click();
  }
  async function copyCase(page, c, shotName) {
    await showMenu(page, c.id);
    const label = c.kind === 'home' ? 'Copy link to my Home' : 'Copy link';
    const action = menu(page).getByRole('menuitem', { name: label, exact: true });
    await action.waitFor();
    if (shotName) await shot(page, shotName);
    await action.click();
    await page.getByText('Copied', { exact: true }).waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(new URL(link).origin, 'https://lava89.lkjsxc.com');
    assert.ok(!/not-portable|title=|pos=|account=|draft=/.test(link));
    return link;
  }
  async function receive(page, link, expected, signedIn, shotName) {
    const before = await tabs(page);
    const { pathname, search } = new URL(link);
    await page.goto(base + pathname + search);
    await page.waitForURL(`${base}/`);
    const view = page.locator(`.view[data-kind="${expected.kind}"]:visible`);
    await view.waitFor();
    const after = await tabs(page);
    assert.equal(after.length, before.length + 1, 'each deliberate open adds one tab');
    const id = await active(page).getAttribute('data-view');
    assert.ok(id && !before.includes(id));
    const readState = () =>
      page.evaluate(
        ({ id, signedIn }) =>
          JSON.parse(localStorage.getItem(`lkjstr:view:${signedIn ? 'main' : 'guest'}1:${id}`)),
        { id, signedIn },
      );
    const saved = (await readState()) ?? {};
    assert.equal(saved.shareTestPrivate, undefined);
    const { filter, ...fields } = expected.state;
    // Signed in, a napplet's identity lives in the account's workspace record, not this tab's
    // own state (napplet-identity.ts), so its shown name is the evidence.
    const bound = signedIn && expected.kind === 'napplet';
    if (bound) delete fields.id;
    const named = () => active(page).filter({ hasText: 'Clock' }).waitFor();
    if (bound) await named();
    for (const [name, value] of Object.entries(fields)) assert.deepEqual(saved[name], value, name);
    const { open, shown, ...actual } = saved.filter ?? {};
    const { open: _o, ...wanted } = filter ?? {};
    assert.deepEqual(actual, wanted, 'exact applied portable filters');
    if (wanted.reposts === false)
      await view
        .locator('.prow')
        .filter({ hasText: 'Reposts' })
        .getByRole('button', { name: 'Hide' })
        .and(view.locator('[aria-pressed="true"]'))
        .waitFor();
    if (wanted.media === 'none')
      await view
        .locator('.prow')
        .filter({ hasText: 'Media' })
        .getByRole('button', { name: 'Without' })
        .and(view.locator('[aria-pressed="true"]'))
        .waitFor();
    if (wanted.text || expected.state.text)
      assert.equal(
        await view.locator('.fbar input[type="search"]').inputValue(),
        wanted.text ?? expected.state.text,
      );
    if (wanted.people?.length) {
      const chip = view.locator('.person-chips .chip').first();
      await chip.waitFor();
      assert.ok(
        await chip.evaluate((el) => {
          const panel = el.closest('.rpanel').getBoundingClientRect();
          const bounds = el.getBoundingClientRect();
          return bounds.right <= panel.right + 1 && el.scrollHeight <= el.clientHeight + 2;
        }),
        'People chip fits within filter panel',
      );
    }
    if (expected.state.unsupportedFilters)
      await view
        .getByText('Some filters in this link were not understood and are left out.')
        .waitFor();
    if (shotName) await shot(page, shotName);
    await page.waitForFunction(
      ({ id, signedIn }) => {
        const layout = JSON.parse(
          localStorage.getItem(`lkjstr:layout:${signedIn ? 'main' : 'guest'}`),
        );
        return layout?.tabs?.includes(id);
      },
      { id, signedIn },
    );
    await page.reload();
    await view.waitFor();
    assert.deepEqual(await tabs(page), after, 'reload must not replay');
    if (bound) await named();
  }
  return { cases, ownKinds, unsupportedKinds, profile, showMenu, copyCase, receive, menu };
}
