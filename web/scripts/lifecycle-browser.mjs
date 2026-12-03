// Playwright normally forces every tab focused. Attach to a fresh browser
// without that override so background tabs really become hidden and freeze.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, webkit } from 'playwright-core';

export async function withLifecycleBrowser(mode, test) {
  if (mode.startsWith('webkit')) {
    const browser = await webkit.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      await test(context, mode);
    } finally {
      await browser.close();
    }
    return;
  }
  const profile = await mkdtemp(join(tmpdir(), 'lava89-life-'));
  const child = spawn(
    process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    [
      '--no-sandbox',
      '--no-first-run',
      '--disable-dev-shm-usage',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      '--window-size=1440,900',
      '--lang=en-US',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir=' + profile,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const stopped = once(child, 'exit');
  let browser;
  try {
    const deadline = Date.now() + 12000;
    let port;
    while (!port && Date.now() < deadline && child.exitCode === null) {
      port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split(
        '\n',
      )[0];
      if (!port) await delay(50);
    }
    if (!port) throw Error('Chromium debugging port unavailable');
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { noDefaults: true });
    await test(browser.contexts()[0], mode);
  } finally {
    await browser?.close();
    child.kill();
    await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
