// Drive profile petnames through the real Worker and a disposable loopback relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { installExtension } from './smoke-visitors.mjs';
import { front, seedWishes, view } from './smoke-wish-support.mjs';

const key = (seed) => Buffer.alloc(32, seed);
const pubkey = (seed) => Buffer.from(schnorr.getPublicKey(key(seed))).toString('hex');
const owner = pubkey(1);
const followed = pubkey(2);
const known = pubkey(3);
const now = Math.floor(Date.now() / 1000) - 60;
const sign = (event, seed = 1) => {
  assert.equal(event.pubkey, pubkey(seed));
  const id = createHash('sha256')
    .update(
      JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]),
    )
    .digest('hex');
  return {
    ...event,
    id,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key(seed))).toString('hex'),
  };
};
const fixture = (seed, kind, content, tags = []) =>
  sign({ pubkey: pubkey(seed), created_at: now, kind, content, tags }, seed);
const fake = fakeRelay();
for (const [seed, name] of [
  [1, 'Mention Reader'],
  [2, 'Ada Followed'],
  [3, 'Grace Known'],
]) {
  fake.add(fixture(seed, 0, JSON.stringify({ name })));
}
const tags = [
  ['p', followed, ''],
  ['x', 'opaque'],
  ['p', known, '', 'Buddy'],
];
const content = 'legacy contact content';
fake.add(fixture(1, 3, content, tags));
fake.add(fixture(2, 1, 'Followed fixture parent'));
fake.add(fixture(3, 1, 'Known fixture parent'));
const relay = createServer((_req, res) => res.writeHead(200).end('{}'));
const ws = new WebSocketServer({ server: relay });
ws.on('connection', (socket) =>
  fake.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  }),
);
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', '--port=0', `--test-relay=${relayUrl}`],
  { cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'] },
);
let browser;
const errors = [];
let refuseSignature = false;
const shots = process.env.PETNAME_SHOTS;
const variants = shots
  ? [
      [390, 'light', 'en'],
      [1440, 'light', 'en'],
      [390, 'dark', 'ja'],
      [1440, 'light', 'ja'],
    ]
  : [
      [390, 'light', 'en'],
      [1440, 'light', 'en'],
    ];
const names = (lang) =>
  lang === 'ja'
    ? { more: 'その他', set: '呼び名を付ける', edit: '呼び名を編集', clear: '消す' }
    : { more: 'More', set: 'Set nickname', edit: 'Edit nickname', clear: 'Clear' };
const note = (page) =>
  page.locator(`${view('global')} .note`, { hasText: 'Followed fixture parent' }).first();
const wait = async (fn, description) => {
  for (let i = 0; i < 350; i++) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(description);
};
try {
  const base = await new Promise((resolve, reject) => {
    server.stdout.once('data', (data) => resolve(String(data).trim()));
    server.once('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  const open = async (width, theme, lang) => {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      locale: lang === 'ja' ? 'ja-JP' : 'en-US',
      hasTouch: width === 390,
      colorScheme: theme,
    });
    await seedWishes(context);
    await context.addInitScript(
      ({ theme, lang }) => {
        if (location.protocol !== 'http:') return;
        localStorage.setItem('lkjstr:settings', JSON.stringify({ theme, language: lang }));
        const layout = JSON.parse(localStorage.getItem('lkjstr:layout:main') ?? '{}');
        if (layout.tabs && !layout.tabs.includes('search')) {
          layout.tabs.push('search');
          localStorage.setItem('lkjstr:layout:main', JSON.stringify(layout));
        }
      },
      { theme, lang },
    );
    await context.route('**/*', (route) =>
      route.request().url().startsWith(base)
        ? route.continue()
        : route.fulfill({ status: 204, body: '' }),
    );
    await context.exposeFunction('fixtureSign', (event) => {
      if (refuseSignature && event.kind === 3) throw new Error('fixture refused signature');
      return sign(event);
    });
    await installExtension(context, relayUrl, owner, errors);
    const page = await context.newPage();
    page.setDefaultTimeout(35000);
    await page.goto(base);
    await page.locator('.view[data-kind="global"] .note').first().waitFor();
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    await front(page, 'global');
    return { context, page };
  };
  for (const [width, theme, lang] of variants) {
    // The fake relay retains every revision. Start each independent size run with
    // only the newest accepted replaceable event, as a normal relay would.
    const contacts = fake.stored.filter((e) => e.kind === 3 && e.pubkey === owner);
    const newest = contacts.sort(
      (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id),
    )[0];
    for (let i = fake.stored.length - 1; i >= 0; i--) {
      const e = fake.stored[i];
      if (e.kind === 3 && e.pubkey === owner && e.id !== newest.id) fake.stored.splice(i, 1);
    }
    const { context, page } = await open(width, theme, lang);
    const label = names(lang);
    const shot = async (id) => {
      if (shots) {
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: `${shots}/${width}-${theme}-${lang}-${id}.png` });
      }
    };
    const checkNote = async (name) => {
      await front(page, 'global');
      await note(page).locator('.name', { hasText: name }).waitFor();
    };
    const profile = async () => {
      await note(page).locator('.name').first().click();
      await page.locator(view('profile')).waitFor();
      await page
        .locator(`${view('profile')} button`, {
          hasText: lang === 'ja' ? /^フォロー中$/ : /^Following$/,
        })
        .first()
        .waitFor();
    };
    const edit = async (name) => {
      const more = page.locator(`${view('profile')} button.icon[aria-label="${label.more}"]`);
      await more.click();
      if (name === label.set) await shot('menu');
      await page.locator('.menu button', { hasText: name }).click();
      await page.locator('.petname-editor input').waitFor();
    };
    try {
      await checkNote('Ada Followed');
      await profile();
      await edit(label.set);
      await shot('empty');
      const input = page.locator('.petname-editor input');
      await input.fill('Budd');
      await shot('filled');
      await input.fill('Buddy');
      await page.locator('.petname-editor .muted', { hasText: 'Grace Known' }).waitFor();
      await shot('duplicate');
      const before = fake.published.length;
      await page.locator('.petname-editor button[type="submit"]').click();
      await wait(
        () => fake.published.slice(before).some((e) => e.kind === 3 && e.tags[0][3] === 'Buddy'),
        'kind 3 save not published',
      );
      const saved = fake.published.slice(before).find((e) => e.kind === 3);
      assert.equal(saved.content, content);
      assert.deepEqual(saved.tags, [['p', followed, '', 'Buddy'], ...tags.slice(1)]);
      await page.locator('.petname-editor').waitFor({ state: 'detached' });
      await page.locator(`${view('profile')} .pname`, { hasText: 'Buddy' }).waitFor();
      await page
        .locator(`${view('profile')} .muted`, { hasText: 'Ada Followed' })
        .first()
        .waitFor();
      await shot('profile');
      await checkNote('Buddy');
      await shot('feed');
      await front(page, 'compose');
      const field = page.locator(`${view('compose')} textarea`);
      for (const query of ['Budd', 'Ada']) {
        await field.fill('');
        await field.pressSequentially(`@${query}`, { delay: 30 });
        const option = page.locator('.mention-menu:not([hidden]) [role="option"]', {
          hasText: 'Ada Followed',
        });
        await option.waitFor();
        assert.match(await option.innerText(), /Buddy/);
      }
      await shot('mention');
      await front(page, 'search');
      const search = page.locator(`${view('search')} input`).first();
      for (const query of ['Budd', 'Ada']) {
        await search.fill(query);
        await search.press('Enter');
        await page
          .locator(`${view('search')} .name`, { hasText: 'Buddy' })
          .first()
          .waitFor();
      }
      // A new context starts with empty local storage and reads the same contact list.
      if (!shots || (width === 390 && lang === 'en')) {
        const fresh = await open(width, theme, lang);
        try {
          await note(fresh.page).locator('.name', { hasText: 'Buddy' }).waitFor();
        } finally {
          await fresh.context.close();
        }
        // A different account in this context cannot borrow the first account's label.
        await page.locator('.acct').click();
        await page.locator('.menu button', { hasText: 'Add account' }).click();
        const npub = bech32.encode('npub', bech32.toWords(Buffer.from(known, 'hex')));
        await page.locator('.view[data-kind="login"]:visible input').fill(npub);
        await page.locator('.view[data-kind="login"]:visible input').press('Enter');
        await page.locator('.acct .ro').waitFor();
        await checkNote('Ada Followed');
        await front(page, 'account');
        await page
          .locator(`${view('account')} .arow`, { hasText: 'Mention Reader' })
          .locator('[data-f=use]')
          .click();
        await page.locator('.acct .ro').waitFor({ state: 'detached' });
        await checkNote('Buddy');
      }
      await checkNote('Buddy');
      await profile();
      await edit(label.edit);
      assert.equal(await page.locator('.petname-editor input').inputValue(), 'Buddy');
      await shot('edit');
      if (width === 1440 && lang === 'ja') {
        refuseSignature = true;
        try {
          await page.locator('.petname-editor input').fill('Refused label');
          await page.locator('.petname-editor button[type="submit"]').click();
          const failure = page.locator('.petname-editor [role="alert"]');
          await failure.waitFor();
          assert.match(await failure.innerText(), /公開できませんでした/);
          assert.equal(await page.locator('.petname-editor input').inputValue(), 'Refused label');
          await shot('publish-failed');
        } finally {
          refuseSignature = false;
        }
      }
      const count = fake.published.length;
      await page.locator('.petname-editor button', { hasText: label.clear }).click();
      await wait(
        () => fake.published.slice(count).some((e) => e.kind === 3 && e.tags[0].length === 3),
        'kind 3 clear not published',
      );
      await checkNote('Ada Followed');
      console.log(`ok petname ${width} ${theme} ${lang}`);
    } catch (e) {
      console.log('failed screen', (await page.locator('body').innerText()).slice(0, 1500));
      await shot('failure');
      throw e;
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  relay.close();
  server.kill();
}
