import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const reason = 'Plot spoilers';
const label = 'Content warning';
const onTitle = 'Content warning: on. Remove it';
const offTitle = 'Content warning: off. Add one';

const view = (page, kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
async function front(page, kind) {
  if (!(await view(page, kind).isVisible()))
    await page.locator(`.tab[data-view="${kind}"]`).click();
  await view(page, kind).waitFor();
  return view(page, kind);
}

function sign(key, { kind, created_at, tags, content }) {
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

async function setup(ctx, relayUrl, pubkey, key) {
  await ctx.exposeFunction('signFixture', (e) => sign(key, e));
  await ctx.addInitScript(
    ({ relayUrl, pubkey }) => {
      Object.defineProperty(window, 'SharedWorker', { value: undefined });
      const seed = (key, value) => {
        if (localStorage.getItem(`lkjstr:${key}`) === null)
          localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
      };
      seed('migration', 'owner-audit-1');
      const layout = {
        type: 'pane',
        id: 'test',
        tabs: ['global', 'compose', 'settings'],
        active: 'global',
      };
      for (const family of ['guest', 'main']) seed(`layout:${family}`, layout);
      for (const account of ['', pubkey])
        seed(`relays:${account}`, [{ url: relayUrl, read: true, write: true, search: true }]);
      window.nostr = {
        getPublicKey: async () => pubkey,
        signEvent: (event) => window.signFixture(event),
      };
    },
    { relayUrl, pubkey },
  );
}

function controls(compose) {
  const row = compose.locator('.ccw');
  return {
    row,
    area: compose.locator('.ctext'),
    toggle: compose.locator('.cbar button:has(.i-warn)'),
    input: row.getByRole('textbox', { name: 'Reason (optional)' }),
    remove: row.getByRole('button', { name: 'Remove content warning' }),
  };
}

async function state({ row, toggle, input, remove }, cw, width) {
  const on = cw !== undefined;
  const title = on ? onTitle : offTitle;
  await expect.pressed(toggle, on);
  assert.equal(await toggle.getAttribute('aria-label'), title);
  assert.equal(await toggle.getAttribute('title'), title);
  await row.waitFor({ state: on ? 'visible' : 'hidden' });
  await toggle.page().mouse.move(0, 0);
  const buttonStyle = await toggle.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      bg: style.backgroundColor,
      color: style.color,
      accent: style.getPropertyValue('--accent').trim(),
      paper: style.getPropertyValue('--bg').trim(),
      radius: style.borderRadius,
      width: style.width,
      height: style.height,
    };
  });
  const pixels = width === 390 ? '40px' : '28px';
  assert.equal(buttonStyle.width, pixels);
  assert.equal(buttonStyle.height, pixels);
  if (on) {
    await row.getByText(label, { exact: true }).waitFor();
    assert.equal(await input.inputValue(), cw);
    assert.equal(await input.getAttribute('placeholder'), 'Reason (optional)');
    assert.equal(await input.getAttribute('maxlength'), '200');
    const rgb = (hex) =>
      `rgb(${hex
        .slice(1)
        .match(/../g)
        .map((pair) => Number.parseInt(pair, 16))
        .join(', ')})`;
    assert.equal(buttonStyle.bg, rgb(buttonStyle.accent));
    assert.equal(buttonStyle.color, rgb(buttonStyle.paper));
    assert.equal(buttonStyle.radius, '8px');
    assert.equal(
      await row.evaluate((el) => getComputedStyle(el).height),
      width === 390 ? '40px' : '32px',
    );
    assert.equal(
      await remove.evaluate((el) => getComputedStyle(el).width),
      width === 390 ? '40px' : '24px',
    );
  } else assert.equal(buttonStyle.bg, 'rgba(0, 0, 0, 0)');
}

async function draft(page, compose, width, cw, content) {
  const field = controls(compose);
  await field.area.fill(content);
  assert.deepEqual(
    await page.evaluate((text) => {
      const saved = Object.keys(localStorage)
        .filter((key) => key.startsWith('lkjstr:view:'))
        .map((key) => JSON.parse(localStorage.getItem(key)))
        .find((value) => value?.text === text);
      return saved ? [Object.hasOwn(saved, 'cw'), saved.cw] : null;
    }, content),
    [cw !== undefined, cw],
  );
  await page.reload();
  await page.locator('.acct:not(.out)').waitFor();
  await front(page, 'compose');
  await state(field, cw, width);
  assert.equal(await field.area.inputValue(), content);
}

async function publish(compose, relay, content) {
  await compose.getByRole('button', { name: 'Post', exact: true }).click();
  const frame = await expect.find(() =>
    relay.frames.find(({ event }) => event.content === content),
  );
  assert.equal(frame.event.kind, 1);
  await compose.locator('.cresult').getByText(/^Sent/).waitFor();
  return frame.event.tags;
}

async function reply(page, parent, width) {
  await front(page, 'global');
  await page.locator(`.note[data-note="${parent}"] .text`).first().click();
  const pane = view(page, 'thread');
  const compose = pane.locator('.tsay');
  const field = controls(compose);
  const bar = compose.locator('.cbar');
  await field.area.waitFor();
  await bar.waitFor({ state: 'hidden' });
  await field.area.focus();
  await bar.waitFor();
  await field.toggle.click();
  await state(field, '', width);
  await page.reload();
  // Without focus or reply text, the restored warning alone keeps the bar visible.
  await pane.locator('.tsay:not(.used)').waitFor();
  assert.equal(await field.area.inputValue(), '');
  await state(field, '', width);
  await bar.waitFor();
  assert.equal(
    await field.input.evaluate((el) => {
      const { fontSize, fontFamily } = getComputedStyle(el, '::placeholder');
      const text = document.createElement('canvas').getContext('2d');
      text.font = `${fontSize} ${fontFamily}`;
      return text.measureText(el.placeholder).width <= el.clientWidth;
    }),
    true,
    'the full reason placeholder fits in the reply row',
  );
}

async function settings(page) {
  const pane = await front(page, 'settings');
  const row = pane.locator('[data-entry="showSensitive"]');
  await pane.getByRole('searchbox').fill('showSensitive');
  await row.getByText('Reading:', { exact: true }).waitFor();
  await row
    .getByText(
      'Show notes that carry a content warning without asking first. Adding a warning to your own post is separate, in the composer.',
      { exact: true },
    )
    .waitFor();
  const box = row.getByRole('checkbox', { name: 'Open notes with content warnings' });
  assert.equal(await box.isChecked(), false);
  await box.check();
  await page.reload();
  await front(page, 'settings');
  await pane.getByRole('searchbox').fill('showSensitive');
  assert.equal(await box.isChecked(), true);
  const compose = await front(page, 'compose');
  await expect.pressed(controls(compose).toggle, false);
}

async function verify(browser, relay, parent, pubkey, key, width, theme) {
  const ctx = await openContext(browser, { ...relay, width, theme });
  try {
    await setup(ctx, relay.relayUrl, pubkey, key);
    const page = await ctx.newPage();
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(relay.base);
    await page.locator('.acct.out').click();
    await view(page, 'account').locator('[data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();

    const compose = await front(page, 'compose');
    const field = controls(compose);
    await state(field, undefined, width);
    await field.toggle.click();
    await state(field, '', width);
    assert.equal(await field.input.evaluate((el) => el === document.activeElement), true);
    assert.equal(
      await field.row.evaluate((el) => {
        const focused = getComputedStyle(el).borderColor;
        const accent = getComputedStyle(el.querySelector('.ccw-label')).color;
        el.querySelector('input').blur();
        return focused === accent && focused !== getComputedStyle(el).borderColor;
      }),
      true,
    );

    const content = (name) => `CW fixture ${width} ${name}`;
    await draft(page, compose, width, '', content('empty'));
    const emptyTags = await publish(compose, relay, content('empty'));
    await state(field, undefined, width);

    await field.toggle.click();
    await field.input.fill(reason);
    await state(field, reason, width);
    await draft(page, compose, width, reason, content('reason'));
    await field.remove.click();
    assert.equal(await field.area.evaluate((el) => el === document.activeElement), true);
    await state(field, undefined, width);
    await draft(page, compose, width, undefined, content('off'));
    const offTags = await publish(compose, relay, content('off'));
    assert.deepEqual(
      offTags.map(([tag]) => tag),
      ['client'],
    );
    assert.deepEqual(emptyTags, [['content-warning', ''], ...offTags]);

    await field.toggle.click();
    await field.toggle.click();
    await state(field, undefined, width);
    await field.toggle.click();
    await field.input.fill(reason);
    await field.area.fill(content('reason'));
    assert.deepEqual(await publish(compose, relay, content('reason')), [
      ['content-warning', reason],
      ...offTags,
    ]);
    await reply(page, parent, width);
    await settings(page);
    assert.deepEqual(errors, []);
    console.log(`ok content warning at ${width}px (${theme})`);
  } finally {
    await ctx.close();
  }
}

const key = schnorr.utils.randomSecretKey();
const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
const parent = sign(schnorr.utils.randomSecretKey(), {
  kind: 1,
  created_at: Math.floor(Date.now() / 1000) - 60,
  tags: [],
  content: 'A local note to reply to',
});
const relay = await startRelay(repo, join(repo, 'dist'));
let browser;
try {
  relay.add(parent);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  await verify(browser, relay, parent.id, pubkey, key, 390, 'light');
  await verify(browser, relay, parent.id, pubkey, key, 1440, 'dark');
} finally {
  try {
    await browser?.close();
  } finally {
    await relay.close();
  }
}
