import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { setupLifecyclePage, withLifecycleBrowser } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

// An engine whose download was cut off, or that trapped, must come back without a page reload. The fixture breaks
// the engine's linear memory, as a Rust panic leaves its state unusable.
if (process.env.LAVA89_LIFECYCLE_XVFB !== '1') {
  const result = spawnSync(
    'xvfb-run',
    ['-a', 'env', 'LAVA89_LIFECYCLE_XVFB=1', process.execPath, ...process.argv.slice(1)],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const ENTRY = 'await Promise.race([init(), deadline]);';
// Cut the engine download once, as a dropped connection does, when the page left the mark.
const CUT =
  "const cut = await caches.delete('lava89-fixture-cut'), whole = self.fetch;" +
  'if (cut) self.fetch = async (...args) => new Response(new ReadableStream({ start: (c) => ' +
  "c.error(new TypeError('cut')) }), { headers: (await whole.apply(self, args)).headers });";
const BREAK =
  CUT +
  'const trapExports = await Promise.race([init(), deadline]);' +
  "new BroadcastChannel('lava89-fixture-trap').onmessage = () => " +
  'new Uint8Array(trapExports.memory.buffer).fill(0xff);';
const dist = await trapDist(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const fixture = await postFixture(dist);
const cases = process.argv.slice(2);
const recoverMs = Number(process.env.LAVA89_TRAP_WAIT ?? 20000);
// Serve a copy whose engine entries listen for the fixture's trap, with matching digests.
async function trapDist(source) {
  const copy = await mkdtemp(join(tmpdir(), 'lava89-trap-'));
  await cp(source, copy, { recursive: true });
  let sw = await readFile(join(copy, 'sw.js'), 'utf8');
  let patched = 0;
  for (const file of await readdir(copy)) {
    if (!/^engine-(shared|worker)-[0-9a-f]+\.js$/.test(file)) continue;
    const text = await readFile(join(copy, file), 'utf8');
    assert.ok(text.includes(ENTRY), 'engine entry shape');
    const next = text.replace(ENTRY, BREAK);
    await writeFile(join(copy, file), next);
    const digest = (body) => createHash('sha256').update(body).digest('hex');
    sw = sw.replace(digest(text), digest(next));
    patched++;
  }
  assert.equal(patched, 2);
  await writeFile(join(copy, 'sw.js'), sw);
  process.on('exit', () => rmSync(copy, { recursive: true, force: true }));
  return copy;
}

async function scenario(context, mode) {
  const name = `trap-${mode}`;
  const body = 'Trap post ' + name;
  const fresh = 'Trap row ' + name;
  const routes = fixture.caseRoutes(name, [], [], body);
  const errors = [];
  try {
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort(),
    );
    await context.exposeFunction('fixtureSign', fixture.sign);
    await setupLifecyclePage(context, mode, routes.readerUrl, fixture.pubkey);
    context.setDefaultTimeout(12000);
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(fixture.base + '/LICENSE.txt');
    await page.evaluate(() => caches.open('lava89-fixture-cut'));
    const openedAt = Date.now();
    await page.goto(fixture.base);
    const global = page.locator('.view[data-kind="global"]:visible');
    const compose = page.locator('.view[data-kind="compose"]:visible');
    await global
      .locator('.note')
      .first()
      .waitFor({ timeout: 30000 }) // a cold engine start under train load
      .catch((error) => {
        console.log(JSON.stringify({ name, errors }));
        throw error;
      });
    console.log(JSON.stringify({ name, startedAfterCut: Date.now() - openedAt, errors }));
    assert.equal(
      await page.evaluate(() => caches.has('lava89-fixture-cut')),
      false,
      'the engine download was cut',
    );
    assert.ok(
      errors.some((e) => e.includes('engine stopped')),
      'the page names the failed engine start',
    );
    errors.length = 0;
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await compose.locator('textarea').waitFor();
    await compose.locator('textarea').fill(body);
    await delay(500);
    const origin = await page.evaluate(() => performance.timeOrigin);
    await page.evaluate(() => new BroadcastChannel('lava89-fixture-trap').postMessage(1));
    const trappedAt = Date.now();
    await delay(300);
    const note = await fixture.sign({
      pubkey: fixture.pubkey,
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: fresh,
    });
    routes.reader.add(note);
    let recovered;
    try {
      await global.getByText(fresh, { exact: true }).first().waitFor({ timeout: recoverMs });
      recovered = Date.now() - trappedAt;
    } finally {
      console.log(JSON.stringify({ name, recovered, errors: errors.slice(0, 8) }));
    }
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin, 'same document');
    assert.equal(await compose.locator('textarea').inputValue(), body, 'draft survived');
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    await compose.locator('.csend[data-phase="sent"]').waitFor();
    assert.ok(
      errors.some((e) => e.includes('engine stopped')),
      'the page names the engine failure',
    );
    console.log('ok engine trap ' + name);
  } finally {
    await Promise.all(context.pages().map((page) => page.close().catch(() => {})));
  }
}
try {
  for (const mode of cases.length ? cases : ['shared', 'fallback']) {
    await withLifecycleBrowser(mode, scenario);
  }
} finally {
  await fixture.close();
}
