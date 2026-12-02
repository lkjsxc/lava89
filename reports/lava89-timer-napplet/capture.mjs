// Captures Timer at phone and wide tiles, dark/light, en/ja: idle, two running, one ringing, alarms. Then builds sheet.png.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = path.resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(root + '/web/package.json')('playwright-core');
const out = path.join(import.meta.dirname, 'captures');
const file = pathToFileURL(root + '/napplets/timer.html').href;
const start = new Date('2026-12-02T12:00:00+09:00').getTime();
const shapes = { phone: { width: 390, height: 780 }, wide: { width: 1280, height: 720 } };
const themes = {
  dark: { background: '#1a1d21', text: '#e7e5df', seal: '#ec6a4f', raised: '#21252a', line: '#343940', faint: '#9e9f9c' },
  light: { background: '#fdfcf9', text: '#1c1c1a', seal: '#d2432c', raised: '#ffffff', line: '#e2e0d8', faint: '#706f69' },
};
const langs = { en: 'en-US', ja: 'ja-JP' };
const names = { en: ['Tea', 'Focus', 'Pasta', 'Wake up', 'Weekend', 'Call home'], ja: ['お茶', '集中', 'パスタ', '起床', '週末', '電話'] };
const t = (ms) => start + 1000 + ms;
function seed(kind, lang) {
  const n = names[lang], tm = (i, name, dur, left, done = 0) => ({ id: 'T' + i, u: start, name, dur, end: t(left), done });
  const al = (i, name, at, days, on) => ({ id: 'A' + i, u: start, name, at, days, on, since: start - 1800000, ack: 0, snz: 0 });
  const s = { v: 1, snd: [1, 0], timers: [], alarms: [] };
  if (kind === 'running') s.timers = [tm(1, n[0], 300000, 192000), tm(2, n[1], 1500000, 1120000)];
  if (kind === 'ringing') s.timers = [tm(3, n[2], 600000, -3000), tm(1, n[0], 300000, 192000)];
  if (kind === 'alarms') s.alarms = [al(1, n[3], '07:00', [1, 2, 3, 4, 5], 1), al(2, n[4], '08:30', [0, 6], 0), al(3, n[5], '22:45', [], 1)];
  return JSON.stringify(s);
}
function fixture({ colors, lang, data }) {
  window.AudioContext = class { state = 'suspended'; resume() { return Promise.resolve(); } };
  if (data && !localStorage.getItem('fx')) localStorage.setItem('fx', JSON.stringify({ timer: data }));
  const store = () => JSON.parse(localStorage.getItem('fx') || '{}');
  window.napplet = {
    theme: { get: async () => ({ colors, lang }), onChanged() {} },
    storage: { getItem: async (k) => store()[k] ?? null, setItem: async (k, v) => localStorage.setItem('fx', JSON.stringify({ ...store(), [k]: v })) },
  };
}
const browser = await chromium.launch({ executablePath: process.env.LAVA89_CHROME, args: ['--no-sandbox'] });
const entries = [], kinds = ['idle', 'running', 'ringing', 'alarms'];
try {
  for (const [shape, size] of Object.entries(shapes)) for (const [theme, colors] of Object.entries(themes)) for (const [lang, locale] of Object.entries(langs)) for (const kind of kinds) {
    const ctx = await browser.newContext({ viewport: size, locale, timezoneId: 'Asia/Tokyo', colorScheme: theme, deviceScaleFactor: 1 });
    await ctx.addInitScript(fixture, { colors, lang: locale, data: seed(kind, lang) });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.clock.install({ time: start });
    await page.goto(file);
    await page.clock.pauseAt(start + 1000);
    await page.waitForSelector('#tForm');
    await page.clock.runFor(1100);
    if (kind === 'alarms' && shape === 'phone') await page.click('#tabA');
    await page.waitForTimeout(150);
    if (kind === 'ringing') await page.waitForSelector('.ringcard');
    const m = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, text: document.body.innerText.length }));
    if (m.over > 0 || errors.length) throw Error(`${shape}-${theme}-${lang}-${kind}: overflow ${m.over} errors ${errors}`);
    const f = path.join(out, `${kind}-${shape}-${theme}-${lang}.png`);
    await page.screenshot({ path: f });
    entries.push({ kind, shape, theme, lang, file: path.basename(f), sha256: createHash('sha256').update(fs.readFileSync(f)).digest('hex') });
    await ctx.close();
  }
  // Contact sheet: one section per tile shape; rows are theme and language, columns are the four states.
  const cell = (e, w) => `<figure><img src="${pathToFileURL(path.join(out, e.file)).href}" width="${w}"><figcaption>${e.kind} · ${e.theme} · ${e.lang}</figcaption></figure>`;
  const section = (shape, w) => `<h2>${shape} tile ${shapes[shape].width}×${shapes[shape].height}</h2><div class="g ${shape}">${entries.filter((e) => e.shape === shape).sort((a, b) => (a.theme + a.lang).localeCompare(b.theme + b.lang) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind)).map((e) => cell(e, w)).join('')}</div>`;
  const html = `<style>body{margin:0;padding:24px;background:#777;font:12px system-ui;color:#fff;width:1480px}h2{margin:24px 0 8px}.g{display:grid;gap:10px}.phone{grid-template-columns:repeat(8,175px)}.wide{grid-template-columns:repeat(4,355px)}figure{margin:0}img{display:block;border:1px solid #0006}figcaption{padding:3px 0}</style>${section('phone', 175)}${section('wide', 355)}`;
  const sheetFile = path.join(out, 'sheet.html');
  fs.writeFileSync(sheetFile, html);
  const sheet = await browser.newPage({ viewport: { width: 1530, height: 800 } });
  await sheet.goto(pathToFileURL(sheetFile).href);
  await sheet.waitForFunction(() => [...document.images].every((i) => i.complete));
  await sheet.screenshot({ path: path.join(import.meta.dirname, 'sheet.png'), fullPage: true });
  fs.writeFileSync(path.join(import.meta.dirname, 'captures.json'), JSON.stringify(entries, null, 2) + '\n');
  fs.rmSync(sheetFile);
  console.log('ok', entries.length, 'captures');
} finally { await browser.close(); }
