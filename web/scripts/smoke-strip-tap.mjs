import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';
import {
  controls,
  input,
  layout,
  many,
  narrowBlank,
  nativePan,
  openFromBlank,
  overflow,
  tabs,
  target,
} from './smoke-strip-tap-cases.mjs';

async function check(browser, base, { label, options, ...mode }) {
  const scenarios = mode.narrow
    ? [[narrowBlank, [...tabs, 'docs~2', 'docs~3']]]
    : [
        [openFromBlank, ['docs']],
        [controls, tabs],
        [overflow, many],
      ];
  if (mode.nativeTouch) scenarios.push([nativePan, many]);
  for (const [scenario, initialTabs] of scenarios) {
    const context = await browser.newContext({
      ...options,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', (route) =>
        route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
      );
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.addInitScript(
        ({ saved, selector, stripSettings }) => {
          localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, accounts: 'none' }));
          localStorage.setItem('lkjstr:layout:guest', JSON.stringify(saved));
          localStorage.setItem(
            'lkjstr:settings',
            JSON.stringify({ language: 'en', closeClicks: 1, ...stripSettings }),
          );
          window.focusedLauncher = false;
          document.addEventListener('focusin', (event) => {
            if (event.target.matches(selector)) window.focusedLauncher = true;
          });
        },
        {
          saved: layout(initialTabs, mode.vertical),
          selector: input,
          stripSettings: mode.narrow ? { tabScale: 1, tabWidth: 85 } : {},
        },
      );
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(7000);
      await page.goto(base);
      await page.locator(`${target} .view[data-kind="docs"]`).waitFor();
      await scenario(page, mode);
      assert.deepEqual(errors, []);
    } catch (error) {
      throw new Error(`${label} / ${scenario.name}`, { cause: error });
    } finally {
      await context.close();
    }
  }
  console.log(`ok strip tap ${label} (${scenarios.length} fresh contexts)`);
}

const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'exit');
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    exited.then(([code]) => {
      throw new Error(`strip tap server exited ${code}`);
    }),
  ]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const desktop = { viewport: { width: 1440, height: 900 } };
  const chrome = await chromium.launch({ executablePath: process.env.LAVA89_CHROME });
  try {
    await check(chrome, base, { label: 'Chromium 1440x900', options: desktop });
    await check(chrome, base, {
      label: 'Chromium 1440x900 vertical',
      options: desktop,
      vertical: true,
    });
    await check(chrome, base, {
      label: 'Chromium 390x844 touch',
      options: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
      touch: true,
      nativeTouch: true,
    });
    await check(chrome, base, {
      label: 'Chromium 420x844 narrow',
      options: { viewport: { width: 420, height: 844 }, hasTouch: true, isMobile: true },
      touch: true,
      narrow: true,
    });
  } finally {
    await chrome.close();
  }
  const safari = await webkit.launch();
  try {
    await check(safari, base, {
      label: 'WebKit iPhone 13',
      options: devices['iPhone 13'],
      touch: true,
    });
  } finally {
    await safari.close();
  }
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill();
  await exited;
}
