// Checks the built public pages (argv[2] is the build directory): no placeholder copy, the changelog lists every
// release tag reachable from HEAD newest first, English and Japanese have the same pages, and the Nostr page is the
// app's chapter with a link to it from About and Getting started.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const problems = [];
const fail = (text) => problems.push(text);
const folder = (lang, id) => (id === 'about' ? `docs/${lang}/` : `docs/${lang}/${id}/`);
const page = (lang, id) => readFileSync(join(out, folder(lang, id), 'index.html'), 'utf8');
// About is the language's own index.html; every other page is a directory beside it.
const pages = (lang) =>
  readdirSync(join(out, 'docs', lang))
    .map((name) => (name === 'index.html' ? 'about' : name))
    .sort();
const text = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');

const en = pages('en');
const ja = pages('ja');
if (JSON.stringify(en) !== JSON.stringify(ja)) fail(`page sets differ: en ${en} / ja ${ja}`);
const ids = en;
for (const id of ['about', 'features', 'guide', 'nostr', 'shortcuts', 'faq', 'nips', 'changelog'])
  if (!ids.includes(id)) fail(`missing page ${id}`);

const placeholders =
  /現在のチェックアウト|このチェックアウト|current checkout|this checkout|\bTODO\b|\bTBD\b|lorem ipsum|placeholder/i;
for (const lang of ['en', 'ja'])
  for (const id of ids) {
    const body = text(page(lang, id));
    if (placeholders.test(body)) fail(`${lang}/${id}: placeholder copy`);
    if (/lkjstr/i.test(body)) fail(`${lang}/${id}: old product name`);
  }

const tags = execFileSync(
  'git',
  ['tag', '--merged', 'HEAD', '--list', 'v[0-9]*', '--sort=-v:refname'],
  {
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter(Boolean);
if (!tags.length) fail('no release tag is reachable from HEAD (fetch tags)');
for (const lang of ['en', 'ja']) {
  const entries = [...page(lang, 'changelog').matchAll(/<h2>(v\d+\.\d+\.\d+)[ ・·]/g)].map(
    (m) => m[1],
  );
  // A release tagged after hand-in must not fail a slice that is waiting to merge: the newest entry may be at
  // most one tag behind the newest tag reachable now (that tag's entry arrives with the release after it).
  if (entries[0] !== tags[0] && entries[0] !== tags[1])
    fail(`${lang} changelog newest is ${entries[0]}, newest tag is ${tags[0]}`);
  // Every reachable tag has its entry. Tags that were moved off main before a rebase (v0.4.0, v0.4.1) are not
  // reachable from HEAD and may be missing from a fresh clone, so extra older entries are allowed, in order.
  const key = (v) => v.slice(1).split('.').map(Number);
  const newer = (a, b) => {
    const [x, y] = [key(a), key(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] > y[i];
  };
  for (const tag of tags.slice(entries[0] === tags[0] ? 0 : 1))
    if (!entries.includes(tag)) fail(`${lang} changelog lacks ${tag}`);
  for (let i = 1; i < entries.length; i++)
    if (!newer(entries[i - 1], entries[i]))
      fail(`${lang} changelog is not newest first at ${entries[i]}`);
}

for (const lang of ['en', 'ja']) {
  for (const id of ['about', 'guide'])
    if (!page(lang, id).includes(`href="/docs/${lang}/nostr/"`))
      fail(`${lang}/${id}: no link to the Nostr page`);
  const h2 = page(lang, 'nostr').match(/<h2>/g)?.length ?? 0;
  if (h2 !== 11) fail(`${lang}/nostr has ${h2} parts, expected 11`);
}
const sitemap = existsSync(join(out, 'sitemap.txt'))
  ? readFileSync(join(out, 'sitemap.txt'), 'utf8')
  : '';
for (const lang of ['en', 'ja'])
  if (!sitemap.includes(`/docs/${lang}/nostr/`)) fail(`sitemap lacks ${lang}/nostr`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`ok docs pages: ${ids.length} pages in two languages, changelog at ${tags[0]}`);
