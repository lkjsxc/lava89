// Static discovery metadata. No user data or dynamic routes enter the manifest.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ORIGIN = 'https://lava89.lkjsxc.com';
const repo = new URL('../..', import.meta.url);
const LANGS = ['en', 'ja', 'x-default'];
const BOTS = [
  '*',
  'Googlebot',
  'Googlebot-Image',
  'Google-Extended',
  'Bingbot',
  'DuckDuckBot',
  'YandexBot',
  'Applebot',
  'OAI-SearchBot',
  'GPTBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'ClaudeBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
];
// IndexNow ownership key: deliberately public and stable across releases.
const INDEXNOW = '03a4657de4826cffcc923f447aa8877d';

/** The address of a public page: a directory, so no file name shows (owner Post 438063). About is the language's own. */
export const docsPath = (lang: string, id: string): string =>
  id === 'about' ? `/docs/${lang}/` : `/docs/${lang}/${id}/`;
export const PRIVACY_PATH = '/docs/privacy/';
/** The file a public address is served from, below the build directory. */
export const fileOf = (path: string): string => `${path.slice(1)}index.html`;

export function alternates(path: string): { code: string; href: string }[] {
  const pair = /^\/docs\/(en|ja)\/(.*)$/.exec(path);
  // The shell and privacy policy are single bilingual URLs, not translated copies.
  return pair
    ? LANGS.map((code) => ({
        code,
        href: `${ORIGIN}/docs/${code === 'x-default' ? 'en' : code}/${pair[2]}`,
      }))
    : [{ code: 'x-default', href: ORIGIN + path }];
}

export function alternateLinks(path: string): string {
  return alternates(path)
    .map(({ code, href }) => `<link rel="alternate" hreflang="${code}" href="${href}">`)
    .join('\n');
}

export function appSchema(description: string): string {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${ORIGIN}/#website`,
        name: 'lava89',
        url: `${ORIGIN}/`,
        inLanguage: ['en', 'ja'],
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${ORIGIN}/#application`,
        name: 'lava89',
        url: `${ORIGIN}/`,
        description,
        applicationCategory: 'SocialNetworkingApplication',
        operatingSystem: 'Web browser',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
        image: `${ORIGIN}/icon-512.png`,
        sameAs: 'https://github.com/lkjsxc/lava89',
        inLanguage: ['en', 'ja'],
      },
    ],
  };
  // A JSON data block, not executable JavaScript; escape HTML end-tag openers.
  return `<script type="application/ld+json">${JSON.stringify(graph).replaceAll('<', '\\u003c')}</script>`;
}

function lastmod(path: string): string {
  const sources =
    path === '/'
      ? ['web/src/index.html', 'web/scripts/discovery.ts']
      : path === PRIVACY_PATH
        ? ['web/src/static/privacy.html']
        : [
            'web/scripts/site.ts',
            'web/scripts/discovery.ts',
            'web/scripts/site-words-en.ts',
            'web/scripts/site-words-ja.ts',
            'web/src/shared',
            'web/src/strings',
          ];
  try {
    return execFileSync('git', ['log', '-1', '--format=%as', '--', ...sources], {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export function buildDiscovery(out: string, paths: string[], about: string): void {
  const urls = paths.map((path) => ORIGIN + path);
  writeFileSync(join(out, 'sitemap.txt'), `${urls.join('\n')}\n`);
  const entries = paths.map((path) => {
    const date = lastmod(path);
    const links = alternates(path)
      .map(({ code, href }) => `<xhtml:link rel="alternate" hreflang="${code}" href="${href}"/>`)
      .join('');
    return `  <url><loc>${ORIGIN + path}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}${links}</url>`;
  });
  writeFileSync(
    join(out, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
      entries.join('\n') +
      '\n</urlset>\n',
  );
  writeFileSync(
    join(out, 'robots.txt'),
    BOTS.map((bot) => `User-agent: ${bot}\nAllow: /\n`).join('\n') +
      `\nSitemap: ${ORIGIN}/sitemap.xml\nSitemap: ${ORIGIN}/sitemap.txt\n`,
  );
  writeFileSync(
    join(out, 'llms.txt'),
    '# lava89\n\n> ' +
      about +
      '\n\n' +
      'The public documentation is available in English and Japanese.\n\n' +
      '## Documentation\n\n' +
      paths
        .filter((path) => /^\/docs\/(en|ja)\//.test(path))
        .map((path) => {
          const [, , lang = '', page = ''] = path.split('/');
          return `- [${page || 'about'} (${lang})](${ORIGIN + path})`;
        })
        .join('\n') +
      `\n- [Privacy policy](${ORIGIN + PRIVACY_PATH})\n- [Source code](https://github.com/lkjsxc/lava89)\n`,
  );
  writeFileSync(join(out, `${INDEXNOW}.txt`), INDEXNOW);
}
