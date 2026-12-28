// Build-time HTML only: public pages share the app's Docs prose, translations and key table.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIGURES, figureOf, figureSrc, openOf } from '../src/shared/guide-figures.ts';
import { GUIDE_PARTS, settingsReference } from '../src/shared/guide-parts.ts';
import { getLang, type Key, setLang, t } from '../src/shared/i18n.ts';
import { groupText, KEY_GROUPS, KEYS, type KeyId, keyCaps, keyText } from '../src/shared/keys.ts';
import { NOSTR_PARTS } from '../src/shared/nostr-parts.ts';
import {
  alternateLinks,
  appSchema,
  buildDiscovery,
  docsPath,
  fileOf,
  ORIGIN,
  PRIVACY_PATH,
} from './discovery.ts';
import { siteEn } from './site-words-en.ts';
import { siteJa } from './site-words-ja.ts';

export { ORIGIN } from './discovery.ts';
export const PAGE_IDS = Object.keys(siteEn.pages) as (keyof typeof siteEn.pages)[];
const here = fileURLToPath(new URL('..', import.meta.url));
export const escapeHtml = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
/** A guide picture without script: the reader's colour scheme picks the theme, reduced motion the still. */
const figureHtml = (id: string): string => {
  const f = FIGURES[id];
  if (!f) return '';
  const src = (theme: 'light' | 'dark', still = false) => figureSrc(id, getLang(), theme, still);
  const motion = '(prefers-reduced-motion: reduce)';
  const dark = '(prefers-color-scheme: dark)';
  return `<figure class="fig"><picture><source media="${motion} and ${dark}" srcset="${src('dark', true)}"><source media="${motion}" srcset="${src('light', true)}"><source media="${dark}" srcset="${src('dark')}"><img src="${src('light')}" alt="${escapeHtml(t(f.alt))}" width="${f.width}" height="${f.height}" loading="lazy" decoding="async"></picture><figcaption>${escapeHtml(t(f.caption))}</figcaption></figure>`;
};
/** Blank lines part paragraphs, `## ` starts a heading (an h2, or an h3 when `depth` is 3), `- ` lines are a list,
 * `[[figure:<id>]]` is a picture, `[[open:<kind>]]` a link that opens that tab in lava89 (its `/t/` address). */
const prose = (s: string, depth: 2 | 3 = 2): string =>
  s
    .split('\n\n')
    .map((block) => {
      const id = figureOf(block);
      if (id) return figureHtml(id);
      const kind = openOf(block);
      if (kind)
        return `<p class="open"><a href="/t/${kind}">${escapeHtml(t('docs.open', { tab: t(`view.${kind}` as Key) }))}</a></p>`;
      const lines = block.split('\n');
      let heading = '';
      if (lines[0]?.startsWith('## '))
        heading = `<h${depth}>${escapeHtml(lines.shift()!.slice(3))}</h${depth}>`;
      if (!lines.length) return heading;
      return (
        heading +
        (lines.every((line) => line.startsWith('- '))
          ? `<ul>${lines.map((line) => `<li>${escapeHtml(line.slice(2))}</li>`).join('')}</ul>`
          : `<p>${escapeHtml(lines.join('\n'))}</p>`)
      );
    })
    .join('\n');

/** Writes one public page at the file its address is served from. */
function put(out: string, path: string, html: string): void {
  const file = join(out, fileOf(path));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

export function buildPublicPages(out: string): void {
  const paths = ['/', PRIVACY_PATH];
  put(out, PRIVACY_PATH, readFileSync(join(here, 'src/static/privacy.html'), 'utf8'));
  for (const lang of ['en', 'ja'] as const) {
    setLang(lang);
    const words = lang === 'en' ? siteEn : siteJa;
    for (const id of PAGE_IDS) {
      const [heading, description] = words.pages[id];
      const title = `${heading} | lava89`;
      const path = docsPath(lang, id);
      const url = ORIGIN + path;
      const other = lang === 'en' ? 'ja' : 'en';
      // The Nostr page is the app's chapter "Nostr, explained": each part's title is an h2, its sections h3.
      let body =
        id === 'shortcuts'
          ? ''
          : id === 'nostr'
            ? NOSTR_PARTS.map(
                (part) =>
                  `<h2>${escapeHtml(t(`docs.nostr.${part}` as Key))}</h2>${prose(t(`docs.nostr.${part}.b` as Key), 3)}`,
              ).join('\n')
            : prose(words[id as Exclude<typeof id, 'nostr'>]);
      if (id === 'about')
        body =
          prose(t('about.what')) +
          prose(t('docs.what.b').split('\n\n').slice(1).join('\n\n')) +
          body;
      // The guide page ends with the app's guide to every feature: each part's title an h2, its sections h3.
      if (id === 'guide')
        body +=
          prose(`## ${t('docs.filters')}\n${t('docs.filters.b')}`) +
          prose(t('docs.filters.rich')) +
          GUIDE_PARTS.map(
            (part) =>
              `<h2>${escapeHtml(t(`docs.guide.${part}` as Key))}</h2>${prose(t(`docs.guide.${part}.b` as Key), 3)}`,
          ).join('\n') +
          `<h2>${escapeHtml(t('docs.guide.everySetting'))}</h2>${prose(settingsReference(), 3)}`;
      if (id === 'faq')
        body +=
          prose(`## ${t('docs.keys')}\n${t('docs.keys.b')}`) +
          prose(`## ${t('docs.privacy')}\n${t('docs.privacy.b')}`) +
          prose(t('docs.previewPrivacy'));
      if (id === 'shortcuts')
        body =
          `<p>${escapeHtml(words.shortcutIntro)}</p>` +
          KEY_GROUPS.map(
            (group) =>
              `<h2>${escapeHtml(t(groupText(group)))}</h2><dl>${(Object.keys(KEYS) as KeyId[])
                .filter((key) => KEYS[key].group === group)
                .map(
                  (key) =>
                    `<dt><kbd>${escapeHtml(keyCaps(key, false).join(' / '))}</kbd></dt><dd>${escapeHtml(t(keyText(key)))}</dd>`,
                )
                .join('')}</dl>`,
          ).join('\n') +
          prose(`## ${t('docs.hints')}\n${t('docs.hints.b')}`);
      if (id === 'about' || id === 'guide')
        body += `<p class="more"><a href="${docsPath(lang, 'nostr')}">${escapeHtml(words.nostrLink)}</a></p>`;
      put(
        out,
        path,
        `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description!)}">
<link rel="canonical" href="${url}">
${alternateLinks(path)}
${id === 'about' ? appSchema(description!) : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="lava89">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description!)}">
<meta property="og:url" content="${url}">
<meta property="og:locale" content="${lang === 'en' ? 'en_US' : 'ja_JP'}">
<meta property="og:locale:alternate" content="${lang === 'en' ? 'ja_JP' : 'en_US'}">
<meta property="og:image" content="${ORIGIN}/icon-512.png">
<meta property="og:image:alt" content="lava89">
<meta property="og:image:width" content="512">
<meta property="og:image:height" content="512">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description!)}">
<meta name="twitter:image" content="${ORIGIN}/icon-512.png">
<link rel="icon" href="/favicon.ico" type="image/x-icon">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<header><a class="brand" href="${docsPath(lang, 'about')}">lava89</a><a href="${docsPath(other, id)}" lang="${other}" hreflang="${other}">${words.language}</a><a class="open" href="/">${words.open}</a></header>
<nav aria-label="${t('view.docs')}">${PAGE_IDS.map((page) => `<a href="${docsPath(lang, page)}"${page === id ? ' aria-current="page"' : ''}>${escapeHtml(words.pages[page][0]!)}</a>`).join('')}</nav>
<main><article><h1>${escapeHtml(heading!)}</h1><p class="lede">${escapeHtml(description!)}</p>${body}</article></main>
<footer><a href="${PRIVACY_PATH}">${words.privacy}</a><a href="/LICENSE.txt">${words.licence}</a><a href="https://github.com/lkjsxc/lava89">${words.source}</a></footer>
</body>
</html>
`,
      );
      paths.push(path);
    }
  }
  setLang('en');
  buildDiscovery(out, paths, siteEn.pages.about[1]!);
  copyFileSync(join(here, 'src/static/site.css'), join(out, 'site.css'));
}

// The host's native HTTP regression uses the same generator in an isolated asset fixture.
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2])
  buildPublicPages(process.argv[2]);
