import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { chromium, firefox } from 'playwright-core';
import { launchLifecycleChromium } from '../../web/scripts/lifecycle-browser.mjs';
import { observePorts } from './transport-observer.mjs';

export const browsers = { chromium, firefox };
export const viewport = { width: 1440, height: 900 };

export async function serveBuild(dist, relayUrl) {
  const child = spawn(process.execPath, ['web/scripts/serve.ts', `--dist=${dist}`,
    '--port=0', `--test-relay=${relayUrl}`, '--test-relay-info'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  try {
    const base = await Promise.race([
      once(child.stdout, 'data').then(([data]) => String(data).trim()),
      exited.then(([code]) => { throw Error(`serve exited ${code}`); }),
    ]);
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw Error('Missing loopback serve address');
    return { base, async close() { child.kill(); await exited; } };
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function launchBrowser(name, directory, headed, executablePath) {
  if (headed && name === 'chromium') {
    const launch = await launchLifecycleChromium(directory, chromium.executablePath());
    try {
      const browser = await launch.connect();
      return { context: browser.contexts()[0], async close() {
        try { await browser.close(); } finally { await launch.close(); }
      } };
    } catch (error) {
      await launch.close();
      throw error;
    }
  }
  const context = await browsers[name].launchPersistentContext(directory, {
    executablePath, headless: !headed, viewport, locale: 'en-US', serviceWorkers: 'block',
  });
  return { context, close: () => context.close() };
}

export async function openBrowser(name, directory, base, relays, fixtureIds, headed, account, executablePath) {
  const browser = await launchBrowser(name, directory, headed, executablePath);
  const { context } = browser;
  try {
    const allowedOrigins = new Set([base, ...relays.map(({ url }) => new URL(url).origin.replace(/^ws:/, 'http:'))]);
    await context.route('**/*', (route) =>
      allowedOrigins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await observePorts(context);
    if (account) await context.exposeFunction('signExperienceFixture', account.sign);
    await context.addInitScript(({ base, relays, fixtureIds, nativeChromium, pubkey }) => {
      if (location.origin !== base) return;
      if (nativeChromium) Reflect.deleteProperty(Navigator.prototype, 'serviceWorker');
      const put = (key, value) => {
        if (localStorage.getItem('lkjstr:' + key) === null)
          localStorage.setItem('lkjstr:' + key, JSON.stringify(value));
      };
      put('migration', 'owner-audit-1');
      put('layout:guest', { type: 'pane', id: 'g', tabs: ['global'], active: 'global' });
      put('relays:', relays);
      if (pubkey) {
        put('relays:' + pubkey, relays);
        put('settings', { language: 'en', relaySync: false, closeClicks: 1 });
        put('layout:main', {
          type: 'split', id: 'root', dir: 'row', sizes: [0.72, 0.28], children: [
            { type: 'pane', id: 'reader', tabs: ['global', 'docs'], active: 'global' },
            { type: 'pane', id: 'writer', tabs: ['compose'], active: 'compose' },
          ],
        });
        window.nostr = { getPublicKey: async () => pubkey, signEvent: window.signExperienceFixture };
      }
      const expected = new Set(fixtureIds);
      const firstUsable = () => {
        const feed = document.querySelector('.view[data-kind="global"]');
        const box = feed?.getBoundingClientRect();
        if (box?.height) {
          for (const row of feed.querySelectorAll('.list > .note[data-key]')) {
            if (!expected.has(row.dataset.key)) continue;
            const text = row.querySelector('.text');
            const rect = text?.getBoundingClientRect();
            if (rect?.height && rect.bottom > box.top && rect.top < box.bottom && text.textContent.trim()) {
              window.experienceFirstUsable = { id: row.dataset.key,
                ms: performance.now(), navigationAt: performance.timeOrigin };
              return;
            }
          }
        }
        requestAnimationFrame(firstUsable);
      };
      requestAnimationFrame(firstUsable);
    }, { base, relays, fixtureIds, nativeChromium: headed && name === 'chromium', pubkey: account?.pubkey });
    context.setDefaultTimeout(4500);
    return browser;
  } catch (error) {
    await browser.close();
    throw error;
  }
}

function workerTicks(processes) {
  const workers = [];
  for (const { id, type } of processes) {
    if (type !== 'renderer') continue;
    try {
      for (const tid of readdirSync(`/proc/${id}/task`)) {
        const path = `/proc/${id}/task/${tid}`;
        const label = readFileSync(`${path}/comm`, 'utf8').trim();
        if (!label.startsWith('SharedWorker') && label !== 'DedicatedWorker') continue;
        const stat = readFileSync(`${path}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        workers.push({ key: `${id}:${tid}:${fields[19]}`, ticks: Number(fields[11]) + Number(fields[12]) });
      }
    } catch { /* A renderer can exit while its threads are sampled. */ }
  }
  return workers.length === 1 ? workers[0] : null;
}

// Same CDP TaskDuration and Linux Worker-thread ticks as the timeline CPU probe.
export async function cpuSampler(context, page, name) {
  if (name !== 'chromium') return { unavailable: 'Chromium CDP metrics are unavailable' };
  try {
    const hz = process.platform === 'linux' ? Number(execFileSync('getconf', ['CLK_TCK'])) : null;
    const browserSession = await context.browser()?.newBrowserCDPSession();
    const pageSession = await context.newCDPSession(page);
    await pageSession.send('Performance.enable');
    return { async sample() {
      const { metrics } = await pageSession.send('Performance.getMetrics');
      const task = metrics.find(({ name }) => name === 'TaskDuration')?.value;
      const processes = hz && browserSession ? (await browserSession.send('SystemInfo.getProcessInfo')).processInfo : [];
      return { at: performance.now(), pageTaskMs: task === undefined ? null : task * 1000,
        worker: workerTicks(processes), tickMs: hz ? 1000 / hz : null };
    } };
  } catch (error) {
    return { unavailable: String(error) };
  }
}

export function cpuDelta(before, after) {
  return {
    elapsedMs: Math.round(after.at - before.at),
    pageTaskMs: before.pageTaskMs != null && after.pageTaskMs >= before.pageTaskMs &&
      after.pageTaskMs != null ? Math.round(after.pageTaskMs - before.pageTaskMs) : null,
    workerMs: before.worker && before.worker.key === after.worker?.key
      ? (after.worker.ticks - before.worker.ticks) * before.tickMs : null,
  };
}
