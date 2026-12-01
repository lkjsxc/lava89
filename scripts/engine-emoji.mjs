// Real Worker emoji-set conformance; every socket and fixture belongs to this run.
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { loadavg } from 'node:os';
import { createInterface } from 'node:readline';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { workerBoot } from './engine-harness-boot.mjs';
import { fixtureProcess } from './engine-fixture-process.mjs';
import { validateReplies } from './engine-contract.mjs';

const pkg = resolve(process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-pkg');
const out = resolve(process.env.LAVA89_ENGINE_REPORT ?? 'tmp/engine-emoji');
const tmp = process.env.LAVA89_TEST_TMPDIR ?? join(resolve(process.env.CARGO_TARGET_DIR ?? 'target', '..'), 'tmp');
await Promise.all([mkdir(out, { recursive: true }), mkdir(tmp, { recursive: true })]);
let profile;
const report = { startedAt: new Date().toISOString(), loadStart: loadavg(), package: pkg, checks: [], cleanup: {} };
report.wasmSha256 = createHash('sha256').update(await readFile(join(pkg, 'lava89_engine_bg.wasm'))).digest('hex');
const check = (name, ok) => { report.checks.push({ name, ok }); if (!ok) throw new Error(name); };
let context, page, signer, lines, timer, origin;
let held = [], events = [], controls = [], forbidden = 0, requestsDropped = 0;
let holdSets = true;
const matches = (event, f) => (!f.ids || f.ids.includes(event.id)) &&
  (!f.authors || f.authors.includes(event.pubkey)) && (!f.kinds || f.kinds.includes(event.kind)) &&
  (f.since === undefined || event.created_at >= f.since) && (f.until === undefined || event.created_at <= f.until) &&
  Object.entries(f).filter(([key]) => key.startsWith('#')).every(([key, values]) => event.tags.some(t => t[0] === key.slice(1) && values.includes(t[1])));
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://fixture').pathname;
  if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Emoji conformance</title>');
  if (path === '/worker.js') {
    const guard = `const Socket=globalThis.WebSocket;globalThis.WebSocket=class extends Socket{constructor(url,protocols){if(new URL(url).origin!==${JSON.stringify(origin.replace('http:', 'ws:'))})throw new Error('non-owned relay');if(protocols===undefined)super(url);else super(url,protocols);}send(text){const f=JSON.parse(text);if(!['REQ','CLOSE'].includes(f[0]))throw new Error('read-only fixture');return super.send(text);}};`;
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(guard + workerBoot('/worker.js', origin));
  }
  const file = join(pkg, path);
  if (!file.startsWith(pkg + '/')) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': extname(file) === '.wasm' ? 'application/wasm' : 'text/javascript' }).end(body);
  }
  catch { res.writeHead(404).end(); }
});
const sockets = new bundle.wsServer({ server });
const deliver = (ws, sub, filters) => {
  for (const f of filters) {
    const found = events.filter(e => matches(e, f)).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id)).slice(0, f.limit ?? 200);
    for (const event of found) ws.send(JSON.stringify(['EVENT', sub, event]));
  }
  ws.send(JSON.stringify(['EOSE', sub]));
};
sockets.on('connection', ws => ws.on('message', bytes => {
  const frame = JSON.parse(bytes.toString());
  if (controls.length < 1024) controls.push({ at: Date.now(), frame }); else requestsDropped++;
  if (frame[0] === 'CLOSE') return;
  if (frame[0] !== 'REQ') { forbidden++; return ws.close(); }
  const filters = frame.slice(2);
  if (holdSets && filters.some(f => f.kinds?.includes(30030))) held.push({ ws, sub: frame[1], filters });
  else deliver(ws, frame[1], filters);
}));
async function next(value) {
  if (value !== undefined) signer.stdin.write(JSON.stringify(value) + '\n');
  const result = await lines.next();
  if (result.done) throw new Error('fixture process ended');
  return JSON.parse(result.value);
}
async function run() {
  process.env.LAVA89_PREBUILT_FIXTURES = '1';
  signer = fixtureProcess('engine-fixtures', { stdio: ['pipe', 'pipe', 'pipe'] });
  signer.stderr.resume();
  lines = createInterface({ input: signer.stdout })[Symbol.asyncIterator]();
  const owner = (await next()).note.pubkey;
  const maker = (await next({ fixtureActor: true })).pubkey;
  const at = Math.floor(Date.now() / 1000);
  const sign = (pubkey, created_at, kind, tags, content = '') => next({ pubkey, created_at, kind, tags, content });
  const pack = await sign(maker, at - 2, 30030, [['d', 'animals'], ['title', 'Animals'], ['emoji', 'cat', 'https://images.test/cat.png'], ['emoji', 'home', 'https://images.test/other.png'], ['emoji', 'pien', 'https://images.test/pien-a.png']]);
  const coordinate = `30030:${maker}:animals`, otherCoordinate = `30030:${maker}:faces`;
  const otherPack = await sign(maker, at - 2, 30030, [['d', 'faces'], ['title', 'Faces'], ['emoji', 'pien', 'https://images.test/pien-b.png'], ['emoji', 'cat', 'https://images.test/cat.png']]);
  const list = await sign(owner, at - 1, 10030, [['emoji', 'home', 'https://images.test/own.png'], ['a', coordinate], ['a', otherCoordinate]]);
  const metadata = await sign(maker, at - 3, 0, [['emoji', 'cat', 'https://images.test/profile.png']],
    JSON.stringify({ name: 'Maker :cat:', about: 'Bio :cat: :home:' }));
  const note = await sign(maker, at - 2, 1, [['emoji', 'cat', 'https://images.test/note.png']], 'Note :cat: :home:');
  const reaction = await sign(owner, at - 1, 7, [['e', note.id], ['p', maker], ['emoji', 'cat', 'https://images.test/reaction.png']], ':cat:');
  events = [pack, otherPack, list, metadata, note, reaction];
  const base = `${process.env.HOME}/.cache/ms-playwright`;
  const binary = process.env.LAVA89_CHROME ?? join(base, (await readdir(base)).filter(s => s.startsWith('chromium-')).sort().at(-1), 'chrome-linux64/chrome');
  context = await chromium.launchPersistentContext(profile, { executablePath: binary, headless: true, args: ['--no-sandbox'], serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  await page.goto(origin);
  await page.evaluate(() => { window.messages = []; window.worker = new Worker('/worker.js', { type: 'module' }); window.worker.onmessage = event => window.messages.push(event.data); });
  const wait = (predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 8000 });
  const send = message => page.evaluate(m => window.worker.postMessage(m), message);
  const rows = () => page.evaluate(() => window.messages.filter(m => m.sub === 'emoji' && m.t === 'rows').at(-1));
  await wait(() => window.messages.some(m => m.t === 'ready'));
  await send({ t: 'test.relays', relays: [origin.replace('http:', 'ws:') + '/relay'] });
  await send({ t: 'open', sub: 'emoji', query: { source: 'emoji', account: owner } });
  await send({ t: 'window', sub: 'emoji', anchor: 'top', before: 0, after: 400 });
  const hasSets = () => ['animals', 'faces'].every(d => held.some(r => r.filters.some(f => f.kinds?.includes(30030) && f['#d']?.includes(d))));
  for (let n = 0; n < 100 && !hasSets(); n++) await page.waitForTimeout(50);
  check('verified owner list discovers both referenced sets', hasSets());
  const request = held.find(r => r.filters.some(f => f['#d']?.includes('animals'))), filter = request.filters.find(f => f.kinds?.includes(30030) && f['#d']?.includes('animals'));
  check('set lookup matches exact author and identifier', filter.authors?.length === 1 && filter.authors[0] === maker && JSON.stringify(filter['#d']) === '["animals"]' && filter.limit === 1);
  check('pending set does not claim complete membership', (await rows()).atBottom === false);
  request.ws.send(JSON.stringify(['EVENT', request.sub, { ...pack, content: 'unsigned mutation' }]));
  await page.waitForTimeout(150);
  check('unverified set cannot add a picker row', !(await rows()).rows.some(r => r.code === 'cat'));
  holdSets = false;
  for (const heldRequest of held) deliver(heldRequest.ws, heldRequest.sub, heldRequest.filters);
  held = [];
  await wait(() => window.messages.some(m => m.sub === 'emoji' && m.t === 'rows' && m.rows.filter(r => r.code === 'pien').length === 2 && m.atBottom));
  let current = await rows();
  check('picker rows retain the verified set coordinate', current.rows.some(r => r.key.startsWith(`emoji:${coordinate}:cat:`) && r.source === coordinate && r.set === 'Animals' && r.url === 'https://images.test/cat.png' && r.address === coordinate));
  const home = current.rows.filter(r => r.code === 'home'), pien = current.rows.filter(r => r.code === 'pien');
  check('direct and referenced entries with one code both survive', home.length === 2 && home.some(r => r.source === `10030:${owner}:` && r.url === 'https://images.test/own.png') && home.some(r => r.source === coordinate && r.url === 'https://images.test/other.png'));
  check('two sets retain one code with their own pictures', pien.length === 2 && new Set(pien.map(r => r.url)).size === 2 && new Set(pien.map(r => r.source)).size === 2);
  check('identical code and picture retain each source outside search', current.rows.filter(r => r.code === 'cat' && r.url === 'https://images.test/cat.png').length === 2);
  check('source-code-picture row keys are distinct and within the window', current.rows.length === 6 && new Set(current.rows.map(r => r.key)).size === 6 && current.rows.length <= 400);
  check('verified referenced rows finish the bounded window', current.atBottom === true);
  await send({ t: 'open', sub: 'maker', query: { source: 'profile', pubkey: maker, account: owner } });
  const profiled = await wait(() => window.messages.filter(m => m.sub === 'maker').flatMap(m =>
    m.rows ?? m.ops?.flatMap(o => o.row ? [o.row] : o.rows ?? []) ?? []).find(r => r.kind === 'profile' && r.author.name === 'Maker :cat:'));
  const profileRow = await profiled.jsonValue();
  check('profile name and bio use their signed metadata and leave untagged codes literal',
    profileRow.author.emoji.some(e => e.code === 'cat' && e.url === 'https://images.test/profile.png') &&
    profileRow.about.some(e => e.k === 'emoji' && e.code === 'cat' && e.url === 'https://images.test/profile.png') &&
    profileRow.about.some(e => e.k === 'text' && e.text.includes(':home:')));
  await send({ t: 'open', sub: 'tagged-note', query: { source: 'thread', id: note.id, account: owner } });
  const threaded = await wait(id => window.messages.filter(m => m.sub === 'tagged-note').flatMap(m =>
    m.rows ?? m.ops?.flatMap(o => o.row ? [o.row] : o.rows ?? []) ?? []).find(r => r.id === id && r.reactions.some(e => e.emoji === ':cat:')), note.id);
  const noteRow = await threaded.jsonValue();
  check('note and reaction each use their own signed emoji tag',
    noteRow.segments.some(e => e.k === 'emoji' && e.code === 'cat' && e.url === 'https://images.test/note.png') &&
    noteRow.segments.some(e => e.k === 'text' && e.text.includes(':home:')) &&
    noteRow.reactions.some(e => e.emoji === ':cat:' && e.url === 'https://images.test/reaction.png'));
  await send({ t: 'close', sub: 'tagged-note' });
  await send({ t: 'close', sub: 'maker' });
  validateReplies(await page.evaluate(() => window.messages));
  check('emoji replies conform to the additive frontend protocol', true);
  const cleared = await sign(owner, at, 10030, [['emoji', 'home', 'https://images.test/own.png']]);
  events = [pack, otherPack, cleared]; holdSets = false;
  await send({ t: 'close', sub: 'emoji' });
  await page.evaluate(() => { window.messages = []; });
  await send({ t: 'open', sub: 'emoji', query: { source: 'emoji', account: owner } });
  await wait(() => window.messages.some(m => m.sub === 'emoji' && m.t === 'rows' && m.rows.length === 1 && m.rows[0].code === 'home'));
  check('newest owner list withdraws an already cached set', (await rows()).rows.length === 1);
  await send({ t: 'close', sub: 'emoji' });
  await page.evaluate(() => { window.messages = []; });
  await send({ t: 'open', sub: 'emoji', query: { source: 'emoji', account: maker } });
  await wait(() => window.messages.some(m => m.sub === 'emoji' && m.t === 'rows'));
  check('another account cannot inherit cached set membership', (await rows()).rows.length === 0);
  await send({ t: 'close', sub: 'emoji' });
  check('no browser errors or forbidden relay operations', errors.length === 0 && forbidden === 0 && requestsDropped === 0);
  report.errors = errors;
}
try {
  profile = await mkdtemp(join(tmp, 'emoji-'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  await Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('60-second fixture deadline')), 60000); })]);
} catch (error) { report.failure = String(error); process.exitCode = 1; }
finally {
  clearTimeout(timer);
  await context?.close().catch(() => {});
  report.cleanup.contextClosed = !context || context.pages().length === 0;
  if (signer && signer.exitCode === null && signer.signalCode === null) {
    const ended = once(signer, 'exit');
    signer.stdin.end(); signer.kill('SIGTERM');
    let reapTimer;
    await Promise.race([ended, new Promise(resolve => { reapTimer = setTimeout(resolve, 1000); })]);
    clearTimeout(reapTimer);
    if (signer.exitCode === null && signer.signalCode === null) { signer.kill('SIGKILL'); await ended; }
  }
  report.cleanup.signerExited = !signer || signer.exitCode !== null || signer.signalCode !== null;
  for (const ws of sockets.clients) ws.terminate();
  await new Promise(resolve => sockets.close(resolve));
  if (server.listening) await new Promise(resolve => server.close(resolve));
  if (profile) await rm(profile, { recursive: true, force: true });
  report.cleanup.serverClosed = !server.listening;
  report.cleanup.profileRemoved = true;
  report.finishedAt = new Date().toISOString(); report.loadEnd = loadavg();
  report.forbidden = forbidden; report.requestsDropped = requestsDropped;
  await writeFile(join(out, 'requests.json'), JSON.stringify(controls, null, 2));
  await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2));
}
if (report.failure) console.error(`engine-emoji: ${report.failure}`);
else console.log('ok engine-emoji');
