// Browser profiles and artifacts stay inside this checkout and are removed after every run.
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

export async function shellBrowser({ fixtureTls = false } = {}) {
  const root = fileURLToPath(new URL('../../tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  // Keep a caller's short symlink spelling, but only when its target is inside this checkout.
  const requested = process.env.LAVA89_ENGINE_TMPDIR ?? process.env.TMPDIR;
  const owned = await realpath(root);
  const resolved = requested ? await realpath(requested).catch(() => '') : '';
  const base = resolved === owned || resolved.startsWith(owned + sep) ? requested : root;
  // mkdtemp adds `/sw-` and six characters below the base.
  const scratch = await mkdtemp(join(browserTmp(base, 10), 'sw-'));
  const previousTmp = process.env.TMPDIR;
  let browser;
  try {
    const cache = `${process.env.HOME}/.cache/ms-playwright`;
    const chrome =
      process.env.LAVA89_CHROME ??
      `${cache}/${(await readdir(cache))
        .filter((s) => s.startsWith('chromium-'))
        .sort()
        .pop()}/chrome-linux64/chrome`;
    // These test processes launch browsers sequentially. Playwright uses Node's tmpdir at launch.
    process.env.TMPDIR = scratch;
    browser = await chromium.launch({
      executablePath: chrome,
      args: [
        '--no-sandbox',
        '--host-resolver-rules=MAP media-fixture.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        ...(fixtureTls ? ['--ignore-certificate-errors'] : []),
      ],
    });
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  } finally {
    if (previousTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTmp;
  }
  return {
    newContext: () => browser.newContext(),
    async close() {
      try {
        await browser.close();
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    },
  };
}
