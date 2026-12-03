// A route change can leave navigator.onLine true and produce no lifecycle event.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { webkit } from 'playwright-core';
import { setupLifecyclePage } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const browser = await webkit.launch();
try {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
  });
  const post = 'Post across network handover';
  const missed = 'Other account during network handover';
  let current, silent, accepted, wrote;
  const accountReads = new Set();
  const answered = new Set();
  const probes = [];
  const routes = fixture.caseRoutes('stall', [], [], post, {
    socketOpened(_route, _socket, id) {
      current = id;
    },
    allowFrame: (id) => id !== silent,
    wire(_route, [type, arg, ...filters], id) {
      if (type === 'REQ' && filters.some((f) => f.authors?.includes(fixture.pubkey)))
        accountReads.add(id + '/' + arg);
      if (type === 'REQ' && arg.startsWith('wake')) probes.push(id);
      if (type === 'EVENT' && arg.content === post) {
        if (wrote) assert.equal(arg.id, wrote);
        wrote = arg.id;
      }
    },
    response(_route, [type, id, ok], socket) {
      if (type === 'EOSE' && accountReads.has(socket + '/' + id)) answered.add(socket);
      if (type === 'OK' && ok && id === wrote) accepted = { id, socket };
    },
  });
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === fixture.base ? r.continue() : r.abort(),
  );
  await context.exposeFunction('fixtureSign', fixture.sign);
  await setupLifecyclePage(context, 'webkit', routes.readerUrl, fixture.pubkey);
  const page = await context.newPage();
  await page.goto(fixture.base);
  const global = page.locator('.view[data-kind="global"]:visible');
  const compose = page.locator('.view[data-kind="compose"]:visible');
  await global.locator('.note').first().waitFor();
  await page.locator('.acct.out').click();
  await page.locator('[data-f="extension"]:visible').click();
  await compose.locator('textarea').fill(post);
  await global.locator('.note').first().waitFor();
  const actor = await fixture.sign({ fixtureActor: true });
  const note = await fixture.sign({
    kind: 1,
    pubkey: actor.pubkey,
    tags: [],
    content: missed,
    created_at: Math.floor(Date.now() / 1000),
  });
  // Confirm that this generation has answered an ordinary read before cutting it.
  const deadline = Date.now() + 10_000;
  while (!answered.has(current) && Date.now() < deadline) await delay(25);
  assert.ok(answered.has(current), 'signed-in read route answered');
  silent = current;
  assert.ok(silent);
  routes.reader.add(note);
  await compose.getByRole('button', { name: 'Post', exact: true }).click();
  await compose.locator('textarea').fill('Next draft');
  assert.ok(await compose.getByRole('button', { name: 'Post', exact: true }).isEnabled());
  await Promise.all([
    global.getByText(missed, { exact: true }).waitFor({ timeout: 12_000 }),
    compose.locator('.csend[data-phase="sent"]').waitFor({ timeout: 12_000 }),
  ]);
  assert.deepEqual(
    probes.filter((id) => id === silent),
    [silent],
  );
  assert.ok(accepted && accepted.id === wrote && accepted.socket !== silent);
  assert.equal(routes.reader.published.filter((event) => event.content === post).length, 1);
  console.log('ok lifecycle silent handover');
} finally {
  await browser.close();
  await fixture.close();
}
