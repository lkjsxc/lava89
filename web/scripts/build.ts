// Build: node scripts/build.ts [--watch] [--engine=<dir>]. Writes the static site to ../dist: one HTML file, hashed
// scripts and styles, no inline script (the host's CSP is `script-src 'self' 'wasm-unsafe-eval'`).
// Without --engine the mock is bundled as a worker. With it, the HTML-free engine package
// is published as one hashed dependency graph, including the adapter and both worker entries.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  watch as fsWatch,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { appSchema } from './discovery.ts';
import { emojiTableJson } from './emoji-table.ts';
import { engineAssets } from './engine-assets.ts';
import { buildShellCache } from './shell-cache.ts';
import { buildPublicPages } from './site.ts';

process.env.GOMAXPROCS ??= '4';
const here = new URL('..', import.meta.url).pathname;
const out = join(here, '..', 'dist');
const watch = process.argv.includes('--watch');
const engineDir = process.argv.find((a) => a.startsWith('--engine='))?.slice(9);
const CSS = [
  'ui.css',
  'commands.css',
  'tab-controls.css',
  'link-hints.css',
  'notes.css',
  'who.css',
  'translate.css',
  'event-collection.css',
  'animation.css',
  'post-card.css',
  'refs.css',
  'thread.css',
  'views.css',
  'my-activity.css',
  'period.css',
  'search.css',
  'post.css',
  'compose-media.css',
  'image-editor.css',
  'people.css',
  'act-short.css',
  'profile-edit.css',
  'pages.css',
  'stats.css',
  'channels.css',
  'article.css',
  'dm.css',
  'emoji.css',
  'hub.css',
  'emoji-tab.css',
  'zaps.css',
  'rhythm.css',
  'follow-packs.css',
  'check.css',
  'follow-care.css',
  'notices.css',
  'trending.css',
  'calendar.css',
  'live.css',
  'badges.css',
  'napplets.css',
  'wallet.css',
  'welcome.css',
  'login.css',
];
const STATIC = [
  'icon.svg',
  'icon-dark.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-bot.png', // lava89bot's profile picture: its kind 0 names this address, so it stays (owner Post 437978)
  'icon-maskable.png',
  'apple-touch-icon.png',
  'favicon.ico',
  'manifest.webmanifest',
  'install-wide.png',
  'install-narrow.png',
];

const hashed = (name: string, ext: string, body: string | Uint8Array): string =>
  `${name}-${createHash('sha256').update(body).digest('hex').slice(0, 16)}.${ext}`;
const emit = (name: string, body: string | Uint8Array): string => {
  writeFileSync(join(out, name), body);
  return `/${name}`;
};
const git = (): string => {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: here, stdio: 'pipe' }).toString().trim();
  } catch {
    return 'unknown';
  }
};

/** The release this build is: the tag on HEAD, or else the number after the newest release tag, which is the one the
 * release train gives the next build it ships (scripts/ship-queue.py, `next_tag`); package.json where no tag is known. */
function release(): string {
  const run = (command: string): string =>
    execSync(command, { cwd: here, stdio: 'pipe' }).toString().trim();
  type Parts = [number, number, number];
  const newest = (list: string): Parts | undefined =>
    list
      .split('\n')
      .map((tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag))
      .filter((m) => m !== null)
      .map((m): Parts => [Number(m[1]), Number(m[2]), Number(m[3])])
      .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
  try {
    const tagged = newest(run('git tag --points-at HEAD'));
    if (tagged) return tagged.join('.');
    const last = newest(run('git tag --list'));
    if (last) return [last[0], last[1], last[2] + 1].join('.');
  } catch {
    // no git, or no tags: the package's own number
  }
  return (JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as { version: string })
    .version;
}

function bundledNapplets(): Record<string, object> {
  const directory = join(here, '..', 'napplets');
  const manifests = JSON.parse(readFileSync(join(directory, 'manifests.json'), 'utf8')) as Record<
    string,
    { reference: string; event: { pubkey: string; tags: string[][]; kind: number } }
  >;
  return Object.fromEntries(
    // Owner, 2026-12-12 (Post 235542): lava89 ships only Clock (with its timers and alarms) and Lava lamp.
    ['clock', 'lava-lamp'].map((id) => {
      const entry = manifests[id];
      const html = readFileSync(join(directory, `${id}.html`), 'utf8');
      const hash = createHash('sha256').update(html).digest('hex');
      const hashes = entry?.event.tags.filter(([key]) => key === 'x');
      if (entry?.event.kind !== 35129 || hashes?.length !== 1 || hashes[0]?.[1] !== hash)
        throw new Error(`napplet artifact does not match its manifest: ${id}`);
      const d = entry.event.tags.find(([tag]) => tag === 'd')?.[1];
      if (!d) throw new Error(`napplet manifest has no identifier: ${id}`);
      const proof = { ...entry, address: `${entry.event.kind}:${entry.event.pubkey}:${d}` };
      return [id, id === 'clock' ? { ...proof, html } : proof];
    }),
  );
}

async function bundle(
  entry: string,
  define: Record<string, string>,
  iife = false,
): Promise<string> {
  const r = await esbuild.build({
    entryPoints: [join(here, entry)],
    bundle: true,
    write: false,
    target: ['chrome120', 'firefox128', 'safari17'],
    format: iife ? 'iife' : 'esm',
    minify: !watch,
    sourcemap: watch ? 'inline' : false,
    define,
    logLevel: 'warning',
    legalComments: 'none',
  });
  return r.outputFiles[0]?.text ?? '';
}

async function build(): Promise<void> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const version = release();
  const define = { __VERSION__: JSON.stringify(version), __COMMIT__: JSON.stringify(git()) };

  let engine: string;
  if (engineDir) {
    ({ engine } = engineAssets(engineDir, out));
  } else {
    const js = await bundle('src/engine/mock/worker.ts', define);
    engine = emit(hashed('engine', 'js', js), js);
  }

  const cssText = CSS.map((f) => readFileSync(join(here, 'src/ui', f), 'utf8')).join('\n');
  const css = (await esbuild.transform(cssText, { loader: 'css', minify: !watch })).code;
  const boot = await bundle('src/boot.ts', define, true);
  const emoji = emojiTableJson();
  const bootstrap = await bundle('src/napplets/napplet-bootstrap.ts', define, true);
  const runner = await bundle('src/napplets/napplet-runner.ts', {
    __NAPPLET_BOOTSTRAP__: JSON.stringify(bootstrap),
  });
  const runnerHtml = readFileSync(join(here, 'src/static/napplet-frame.html'), 'utf8').replace(
    '__RUNNER__',
    emit(hashed('napplet-runner', 'js', runner), runner),
  );
  const runnerUrl = emit(hashed('napplet-frame', 'html', runnerHtml), runnerHtml);
  const napplets = bundledNapplets();
  // The downloadable translator (docs/interface-translate.md). Its models come from the host's same-origin directory
  // (docs/hosting-needs.md), never from inside the build; the page names that place in the reader's consent, so it
  // gets the same base as the Worker.
  const assetBase = process.env.LAVA89_OFFLINE_TRANSLATION_ASSET_BASE ?? '/translation-assets';
  if (!/^\/[\w-]+(?:\/[\w-]+)*$/.test(assetBase))
    throw new Error('LAVA89_OFFLINE_TRANSLATION_ASSET_BASE must be a same-origin directory');
  const vendor = join(here, 'vendor', 'bergamot');
  const runtime = readFileSync(join(vendor, 'bergamot-translator.js'), 'utf8');
  const translationWorker = await bundle(
    'src/shared/translation-worker.ts',
    { ...define, __OFFLINE_TRANSLATION_ASSET_BASE__: JSON.stringify(assetBase) },
    true,
  );
  const translationSource = `${runtime}\n${translationWorker}`;
  const translationUrl = emit(
    hashed('translation-worker', 'js', translationSource),
    translationSource,
  );
  emit(
    'BERGAMOT-LICENSE.txt',
    // The Worker also holds eld's language table and the fzstd unpacker.
    [
      join(vendor, 'SOURCE.md'),
      join(vendor, 'LICENSE'),
      join(here, 'vendor/eld/SOURCE.md'),
      join(here, 'vendor/eld/LICENSE'),
      join(here, 'node_modules/fzstd/LICENSE'),
    ]
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n'),
  );
  const app = await bundle('src/main.ts', {
    ...define,
    __EMOJI_URL__: JSON.stringify(emit(hashed('emoji', 'json', emoji), emoji)),
    __NAPPLET_RUNNER__: JSON.stringify(runnerUrl),
    __NAPPLET_BUNDLE__: JSON.stringify(napplets),
    __ENGINE_URL__: JSON.stringify(engine),
    __REAL_ENGINE__: JSON.stringify(Boolean(engineDir)),
    __OFFLINE_TRANSLATION_URL__: JSON.stringify(translationUrl),
    __OFFLINE_TRANSLATION_ASSET_BASE__: JSON.stringify(assetBase),
  });
  const html = readFileSync(join(here, 'src/index.html'), 'utf8')
    .replace(
      '__SCHEMA__',
      appSchema(
        'lava89 is a browser-only, local-first Nostr client. Read and write in a tiled workspace, in English or Japanese.',
      ),
    )
    .replace('__CSS__', emit(hashed('app', 'css', css), css))
    .replace('__BOOT__', emit(hashed('boot', 'js', boot), boot))
    .replace('__APP__', emit(hashed('app', 'js', app), app))
    .replace(
      '__PRELOAD__',
      // The Worker owns its streaming WASM response; a page fetch preload can abort it.
      engineDir ? `<link rel="modulepreload" href="${engine}" />` : '',
    );
  writeFileSync(join(out, 'index.html'), html);
  const move = await bundle('src/move/main.ts', define);
  const moveHtml = readFileSync(join(here, 'src/static/move.html'), 'utf8').replace(
    '__MOVE__',
    emit(hashed('move', 'js', move), move),
  );
  writeFileSync(join(out, 'move.html'), moveHtml);
  for (const f of STATIC) copyFileSync(join(here, '..', 'static', f), join(out, f));
  // The guide's pictures (pnpm guide-media), under /guide/.
  cpSync(join(here, '..', 'static', 'guide'), join(out, 'guide'), { recursive: true });
  copyFileSync(join(here, 'src/static/privacy.html'), join(out, 'privacy.html'));
  copyFileSync(join(here, '..', 'LICENSE'), join(out, 'LICENSE.txt'));
  copyFileSync(join(here, '..', 'NOTICE'), join(out, 'NOTICE.txt'));
  buildPublicPages(out);
  if (engineDir) buildShellCache(out, version);
}

await build();
if (watch) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  for (const source of ['src', '../tiles/src']) {
    fsWatch(join(here, source), { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void build().then(() => console.log('rebuilt'), console.error), 150);
    });
  }
  console.log('watching');
} else console.log('ok build');
