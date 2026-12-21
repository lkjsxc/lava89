import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { shellBrowser } from './offline-browser.mjs';
import { waitFor } from './offline-fixture.mjs';
import { shellWorker } from './shell-cache.ts';

const hash = (body) => createHash('sha256').update(body).digest('hex');

export async function shellHandoff() {
  const resolveDir = fileURLToPath(new URL('../src/', import.meta.url));
  const versions = new Map();
  for (const id of ['a', 'b', 'c']) {
    const release = `0.4.${207 + versions.size}`;
    const result = await build({
      stdin: {
        resolveDir,
        loader: 'ts',
        contents: `
      import {installShell} from './engine/offline-shell.ts';
      import {reloadReport} from './shared/reload.ts';
      window.fixtureReport = reloadReport;
      navigator.serviceWorker.addEventListener('controllerchange', () => window.fixtureChanged = true);
      const field = document.querySelector('textarea');
      const register = ServiceWorkerContainer.prototype.register;
      const update = ServiceWorkerRegistration.prototype.update;
      window.fixtureChecks = 0;
      window.fixtureRegisters = 0;
      window.fixtureUpdates = 0;
      window.fixtureRegistered = false;
      ServiceWorkerContainer.prototype.register = function (...args) {
        window.fixtureChecks++;
        window.fixtureRegisters++;
        return register.apply(this, args).then((registration) => {
          window.fixtureRegistered = true;
          return registration;
        });
      };
      ServiceWorkerRegistration.prototype.update = function () {
        window.fixtureChecks++;
        window.fixtureUpdates++;
        return update.call(this);
      };
      window.fixtureVisible = true;
      Object.defineProperty(document, 'visibilityState', {
        get: () => window.fixtureVisible ? 'visible' : 'hidden',
      });
      sessionStorage.setItem('fixture-loads', Number(sessionStorage.getItem('fixture-loads')) + 1);
      field.value = sessionStorage.getItem('fixture-draft') ?? '';
      field.addEventListener('input', () => sessionStorage.setItem('fixture-draft', field.value));
      document.documentElement.dataset.ready = '${id}';
      // A tab marked broken stands for an engine that never became ready: only it reloads by itself.
      installShell(() => Boolean(field.value), (reload) => {
        const status = document.querySelector('[role="status"]');
        status.textContent = 'A new version is ready.';
        const button = document.createElement('button');
        button.textContent = 'Reload';
        button.onclick = reload;
        status.append(button);
      }, { get: () => sessionStorage.getItem('fixture-broken') !== '1', subscribe: () => () => {} });
    `,
      },
      define: { __VERSION__: JSON.stringify(release) },
      format: 'esm',
      bundle: true,
      write: false,
    });
    const app = result.outputFiles[0].text;
    const appPath = `/app-${hash(app).slice(0, 16)}.js`;
    const index = `<!doctype html><title>shell ${id}</title><textarea></textarea>
      <div role="status"></div><script type="module" src="${appPath}"></script>`;
    const files = new Map([
      [appPath, app],
      ['/index.html', index],
    ]);
    const manifest = [...files].map(([path, content]) => [path, hash(content)]);
    const worker = shellWorker(manifest, release);
    versions.set(id, { appPath, app, index, worker });
  }
  const c = versions.get('c');
  // Identical app and index, different shell build. Exercise an actual claim in a visible idle tab.
  versions.set('repack', {
    ...c,
    worker: shellWorker(
      [
        ['/index.html', hash(c.index)],
        [c.appPath, hash(c.app)],
      ],
      '0.4.209',
    ),
  });
  let serving = 'a';
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    const version = versions.get(serving);
    res.setHeader('cache-control', 'no-store');
    if (pathname === '/sw.js' || pathname === version.appPath)
      return res
        .writeHead(200, { 'content-type': 'text/javascript' })
        .end(pathname === '/sw.js' ? version.worker : version.app);
    if (pathname === '/' || pathname === '/index.html')
      return res.writeHead(200, { 'content-type': 'text/html' }).end(version.index);
    return res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await shellBrowser();
    const context = await browser.newContext();
    const first = await context.newPage();
    await first.goto(origin);
    await waitFor(first, () => navigator.serviceWorker.ready.then(() => true));
    await waitFor(first, () => window.fixtureChecks === 1 && window.fixtureRegistered);
    assert.deepEqual(
      await first.evaluate(() => [window.fixtureRegisters, window.fixtureUpdates]),
      [1, 0],
      'first installation checks through register without an immediate duplicate update',
    );
    await first.locator('textarea').fill('Keep my unsent text');
    const reading = await context.newPage();
    await reading.clock.install();
    await reading.goto(origin);
    await waitFor(reading, () => window.fixtureChecks === 1 && window.fixtureRegistered);
    assert.deepEqual(
      await reading.evaluate(() => [window.fixtureRegisters, window.fixtureUpdates]),
      [1, 0],
      'a controlled page also starts with one registration check',
    );
    await reading.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      window.fixtureVisible = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await reading.clock.fastForward(60_000);
    assert.equal(
      await reading.evaluate(() => window.fixtureChecks),
      1,
      'rapid visibility and focus events are throttled and hidden tabs skip checks',
    );
    serving = 'b';
    await reading.evaluate(() => {
      window.fixtureVisible = true;
      document.dispatchEvent(new Event('visibilitychange'));
      window.fixtureVisible = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(reading, () => window.fixtureChecks === 2);
    assert.deepEqual(
      await reading.evaluate(() => [window.fixtureRegisters, window.fixtureUpdates]),
      [1, 1],
      'resuming after the freshness interval performs one explicit update',
    );
    await first.getByRole('status').filter({ hasText: 'A new version is ready.' }).waitFor();
    assert.equal(await reading.title(), 'shell a', 'a hidden client keeps its running document');
    assert.equal(await first.title(), 'shell a', 'a draft keeps its running document');
    assert.equal(await first.locator('textarea').inputValue(), 'Keep my unsent text');
    assert.equal(
      await first.evaluate(async (path) => (await fetch(path)).text(), versions.get('a').appPath),
      versions.get('a').app,
      'old hashed assets are still available after handoff',
    );
    await reading.evaluate(() => {
      window.fixtureVisible = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // A visible reader left alone for minutes keeps the running document; the notice offers the update.
    const offered = reading.getByRole('status').filter({ hasText: 'A new version is ready.' });
    await offered.waitFor();
    await reading.clock.fastForward(4 * 60_000);
    assert.equal(await reading.title(), 'shell a', 'an idle visible reader is never reloaded');
    await offered.getByRole('button', { name: 'Reload' }).click();
    await reading.locator('html[data-ready="b"]').waitFor({ state: 'attached' });
    assert.equal(await reading.evaluate(() => sessionStorage.getItem('fixture-loads')), '2');
    await waitFor(reading, () => window.fixtureChecks === 1 && window.fixtureRegistered);
    await first.locator('textarea').clear();
    await first.locator('textarea').blur();
    await first.waitForTimeout(6000);
    assert.equal(
      await first.title(),
      'shell a',
      'a finished draft does not reload the page either',
    );
    await first.close();
    // An engine that never became ready may be repaired by the update, so that page reloads once idle.
    await reading.evaluate(() => sessionStorage.setItem('fixture-broken', '1'));
    serving = 'c';
    await reading.clock.fastForward(5 * 60_000);
    await reading.locator('html[data-ready="c"]').waitFor({ state: 'attached' });
    assert.equal(await reading.evaluate(() => sessionStorage.getItem('fixture-loads')), '3');
    assert.match(
      await reading.evaluate(() => window.fixtureReport()),
      /tab reload request=.*shell-update 0\.4\.208 -> 0\.4\.209/,
    );
    await waitFor(reading, () => window.fixtureRegistered);
    serving = 'repack';
    await reading.clock.fastForward(5 * 60_000);
    await waitFor(reading, () => window.fixtureChanged);
    await waitFor(reading, () => navigator.serviceWorker.controller.state === 'activated');
    await reading.clock.fastForward(10_000);
    assert.equal(await reading.evaluate(() => sessionStorage.getItem('fixture-loads')), '3');
    assert.equal(
      await reading.evaluate(() => document.querySelector('[role=status]').textContent),
      '',
    );
    await context.close();
    console.log(
      'ok offline handoff (boot, throttled visibility, no idle reload, offered update, repair reload)',
    );
  } finally {
    await browser?.close();
    await new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    });
  }
}
