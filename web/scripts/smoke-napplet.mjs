import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';

const tmp = join(import.meta.dirname, '..', '..', 'tmp');
mkdirSync(tmp, { recursive: true });
const dist = mkdtempSync(join(tmp, 'smoke-napplet-'));
const runner = '/napplet-frame-0000000000000000.html';
const rawFixture = '/napplet-frame-1111111111111111.html';
const workspaceCsp = readFileSync(
  process.env.LAVA89_WORKSPACE_CSP ?? new URL('./workspace.csp', import.meta.url),
  'utf8',
).trim();
const bundle = async (options) =>
  (await build({ bundle: true, write: false, ...options })).outputFiles[0].text;

try {
  const bootstrap = await bundle({ entryPoints: ['src/napplets/napplet-bootstrap.ts'] });
  writeFileSync(
    join(dist, 'runner.js'),
    await bundle({
      entryPoints: ['src/napplets/napplet-runner.ts'],
      define: { __NAPPLET_BOOTSTRAP__: JSON.stringify(bootstrap) },
    }),
  );
  writeFileSync(
    join(dist, runner),
    readFileSync('src/static/napplet-frame.html', 'utf8').replace('__RUNNER__', '/runner.js'),
  );
  writeFileSync(
    join(dist, 'workspace.js'),
    await bundle({
      define: { __NAPPLET_RUNNER__: JSON.stringify(runner) },
      stdin: {
        resolveDir: process.cwd(),
        contents: `
      import { createNappletFrame } from './src/napplets/napplet-frame.ts';
      import { createNappletEndpoint } from './src/napplets/napplet-inner.ts';
      import { createNappletHost } from './src/napplets/napplet-host.ts';
      import { createSignal } from './src/shared/signal.ts';
      window.openNapplet = (html, raw, scope) => {
        const failed = (reason) => { document.body.dataset.fault = reason; };
        if (raw) createNappletEndpoint(document.body, html, 'Fixture', () => {}, failed);
        else if (scope) {
          document.body.style.setProperty('--bg', '#123456');
          const engine = { accounts: createSignal({ accounts: [] }), me: () => '' };
          const env = { engine, instance: scope.instance, visible: createSignal(true) };
          const manifest = { ...scope, kind: 35129, identifier: 'fixture', id: scope.hash };
          const migration = scope.migrate ? { previousValues: async () => scope.legacy } : undefined;
          createNappletFrame(document.body, html, 'Fixture', failed, () =>
            createNappletHost(env, document.body, manifest, 'Fixture', migration));
        } else createNappletFrame(document.body, html, 'Fixture', failed);
      };
    `,
      },
    }),
  );
  for (const page of ['index.html', rawFixture]) {
    writeFileSync(join(dist, page), '<!doctype html><script defer src="/workspace.js"></script>');
  }
  const server = spawn(process.execPath, ['scripts/serve.ts', `--dist=${dist}`, '--port=0']);
  try {
    const origin = await new Promise((resolve, reject) => {
      server.stdout.once('data', (data) => resolve(data.toString().trim()));
      server.once('error', reject);
      server.once('exit', (code) => reject(new Error(`server exited: ${code}`)));
    });
    for (const engine of [chromium, webkit]) await browserCheck(engine, origin);
  } finally {
    server.kill();
  }
} finally {
  rmSync(dist, { recursive: true, force: true });
}

async function browserCheck(engine, origin) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error(`${engine.name()}: ${error.message}`));
    page.on('console', (message) => {
      if (/Framing .*violates.*Content Security Policy/i.test(message.text()))
        console.error(`${engine.name()}: ${message.text()}`);
    });
    const wait = { timeout: 6500 };
    const mount = async (html, raw = false, scope) => {
      const response = await page.goto(raw ? `${origin}${rawFixture}` : origin);
      const policy = response.headers()['content-security-policy'];
      if (!raw) assert.equal(policy, workspaceCsp);
      await page.evaluate(
        ([html, raw, scope]) => window.openNapplet(html, raw, scope),
        [html, raw, scope],
      );
    };

    const outgoing = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/forbidden-network')) outgoing.push(request.url());
    });
    await mount(`<script>
      const beforeFirstScript = !!window.napplet?.shell;
      const tested = new WeakSet();
      function hasPort(value, remaining) {
        if (value instanceof MessagePort) return true;
        if (!value || !['object', 'function'].includes(typeof value) || tested.has(value) || !remaining) return false;
        tested.add(value);
        try {
          for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
            if (hasPort(descriptor.value, remaining - 1)) return true;
          }
        } catch { /* Cross-origin Window references are opaque. */ }
        return false;
      }
      const reachable = hasPort(window.napplet, 8) || hasPort(window, 3);
      Promise.all([window.napplet.shell.ready(), fetch('${origin}/forbidden-network').then(() => false, () => true)])
        .then(([init, blocked]) => {
          document.body.textContent = JSON.stringify({ beforeFirstScript, domains: init.capabilities.domains,
            blocked, nostr: 'nostr' in window, reachable, opaque: self.origin === 'null' });
        });
    </script>`);
    const iframe = page
      .frameLocator('iframe.napplet-frame')
      .frameLocator('iframe[sandbox="allow-scripts"]');
    await iframe.locator('body').filter({ hasText: 'beforeFirstScript' }).waitFor(wait);
    assert.deepEqual(JSON.parse(await iframe.locator('body').textContent()), {
      beforeFirstScript: true,
      domains: ['shell'],
      blocked: true,
      nostr: false,
      reachable: false,
      opaque: true,
    });
    assert.deepEqual(outgoing, []);

    async function storage(scope, write = false) {
      await mount(
        `<script>
        const { storage, identity, theme, shell } = window.napplet;
        (async () => {
          if (${write}) {
            await storage.setItem('shared', 'data');
            await storage.instance.setItem('specific', 'tile');
          }
          const readback = {
            shared: await storage.getItem('shared'), specific: await storage.instance.getItem('specific'),
            pubkey: await identity.getPublicKey(), background: (await theme.get()).colors.background,
            domain: (await shell.ready()).capabilities.domains.includes('storage'),
          };
          document.body.textContent = JSON.stringify(readback);
        })();
      </script>`,
        false,
        scope,
      );
      await iframe.locator('body').filter({ hasText: 'background' }).waitFor(wait);
      return JSON.parse(await iframe.locator('body').textContent());
    }
    const scope = { author: '1'.repeat(64), hash: '2'.repeat(64), instance: 'first' };
    const expected = {
      shared: 'data',
      specific: 'tile',
      pubkey: '',
      background: '#123456',
      domain: true,
    };
    assert.deepEqual(await storage(scope, true), expected);
    assert.deepEqual(await storage(scope), expected);
    assert.deepEqual(await storage({ ...scope, instance: 'other' }), {
      ...expected,
      specific: null,
    });
    assert.deepEqual(await storage({ ...scope, hash: '3'.repeat(64) }), {
      ...expected,
      shared: null,
      specific: null,
    });
    assert.deepEqual(await storage({ ...scope, author: '4'.repeat(64) }), {
      ...expected,
      shared: null,
      specific: null,
    });
    const builtin = {
      ...scope,
      author: '5'.repeat(64),
      createdAt: 1,
      migrate: true,
      legacy: { shared: 'migrated' },
    };
    assert.deepEqual(await storage(builtin), { ...expected, shared: 'migrated', specific: null });
    assert.deepEqual(await storage(builtin, true), expected);
    const updated = {
      ...builtin,
      hash: '6'.repeat(64),
      createdAt: 2,
      legacy: { shared: 'old source' },
    };
    assert.deepEqual(await storage(updated), expected);

    await page.locator('iframe.napplet-frame').evaluate((frame, path) => {
      frame.src = path;
    }, rawFixture);
    await page
      .locator('body[data-fault="frame-navigation"]')
      .waitFor({ ...wait, state: 'attached' });
    assert.equal(await page.locator('iframe').count(), 0);

    const refuses = async (html, raw = false, expected) => {
      await mount(html, raw);
      await page.locator('body[data-fault]').waitFor({ ...wait, state: 'attached' });
      const fault = await page.locator('body').getAttribute('data-fault');
      assert.ok(expected.includes(fault), `${engine.name()}: expected ${expected}, got ${fault}`);
      assert.equal(await page.locator('iframe').count(), 0);
    };
    for (const hint of ['prerender', 'preconnect', 'dns&#45;prefetch']) {
      await refuses(`<link rel="alternate ${hint}" href="${origin}/forbidden-network">`, false, [
        'artifact-resource-hint',
      ]);
    }
    await refuses('<script>parent.postMessage({type:"napplet.hello"}, "*")</script>', true, [
      'frame-message',
    ]);
    await refuses(
      `<script>parent.postMessage({type:"napplet.hello"}, "*", [new MessageChannel().port1,
      new MessageChannel().port1])</script>`,
      true,
      ['frame-message'],
    );
    await refuses('<script>parent.postMessage({type:"napplet.hello"}, "*")</script>', false, [
      'frame-message',
    ]);
    await refuses('<script>parent.postMessage({type:"unrelated"}, "*")</script>', false, [
      'frame-message',
    ]);
    await refuses('<iframe srcdoc="Local fixture"></iframe>', false, [
      'frame-navigation',
      'frame-port',
      'frame-message',
    ]);
    await refuses(
      '<script>window.napplet.shell.ready().then(() => location.replace("about:blank"))</script>',
      false,
      ['frame-navigation', 'frame-port'],
    );
    assert.deepEqual(outgoing, []);
    console.log(`ok napplet sandbox ${engine.name()}`);
  } finally {
    await browser.close();
  }
}
