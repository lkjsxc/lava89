// The browser binary for local checks: LAVA89_CHROME, else the newest Playwright Chromium installed.
// A pinned build number breaks every check when storage cleanup removes that build.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function newestChrome() {
  if (process.env.LAVA89_CHROME) return process.env.LAVA89_CHROME;
  const root = join(process.env.HOME ?? '', '.cache/ms-playwright');
  const builds = existsSync(root)
    ? readdirSync(root)
        .filter((name) => /^chromium-\d+$/.test(name))
        .map((name) => join(root, name, 'chrome-linux64/chrome'))
        .filter((path) => existsSync(path))
        .sort((a, b) => Number(a.match(/chromium-(\d+)/)[1]) - Number(b.match(/chromium-(\d+)/)[1]))
    : [];
  return builds.at(-1) ?? join(root, 'chromium/chrome-linux64/chrome');
}
