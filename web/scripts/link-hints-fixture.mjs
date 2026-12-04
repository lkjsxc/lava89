import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { schnorr } from '@noble/curves/secp256k1.js';

const now = Math.floor(Date.now() / 1000) - 30;
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

export function seedTimeline({ relayUrl, add }) {
  const account = schnorr.utils.randomSecretKey();
  const stories = [
    ['Rina', 'Sunlight on the narrow path along the river this morning.'],
    ['Jun', 'The small bookshop opens late on Thursdays. I found the poetry shelf at the back.'],
    ['Mika', '窓を開けたら、通りの向こうからパンの香りがした。'],
    ['Nora', 'Coffee on the balcony. It finally feels like a day to leave the windows open.'],
    ['Kai', 'The first frost showed up on the roof tiles before sunrise.'],
    ['Emi', '帰り道に寄った喫茶店。窓際の席から電車がよく見えた。'],
  ];
  const authors = [account, ...stories.slice(1).map(() => schnorr.utils.randomSecretKey())];
  const endings = [
    'I took the long way home.',
    'It was quiet enough to hear the trains.',
    'That part of town changes slowly.',
    'I might bring the small camera tomorrow.',
    'We stopped for a few minutes.',
    'I wrote the address down this time.',
    'The weather held all afternoon.',
    'The side streets were empty.',
    'I hope to go back next week.',
  ];
  const event = (key, kind, content, tags, created_at) =>
    sign(key, { kind, content, tags, created_at });
  for (const [i, key] of authors.entries()) {
    add(event(key, 0, JSON.stringify({ name: stories[i][0] }), [], now - 1800));
    add(event(key, 10002, '', [['r', relayUrl]], now - 1800));
  }
  const own = event(account, 1, stories[0][1], [], now);
  add(own);
  for (let i = 1; i <= 44; i++) {
    const author = (i % (stories.length - 1)) + 1;
    const text = `${stories[author][1]} ${endings[i % endings.length]}${i % 4 === 0 ? ' #morning' : ''}`;
    add(event(authors[author], 1, text, i % 4 === 0 ? [['t', 'morning']] : [], now - i * 44));
  }
  return { pubkey: publicKey(account), own: own.id, sign: (request) => sign(account, request) };
}

export async function timelinePage(browser, fixture, seeded, width, theme, language = 'en') {
  const { base, relayUrl } = fixture;
  const ctx = await browser.newContext({
    viewport: { width, height: width === 1440 ? 900 : 768 },
    colorScheme: theme,
    locale: language === 'ja' ? 'ja-JP' : 'en-US',
    serviceWorkers: 'block',
  });
  try {
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    await ctx.exposeFunction('signFixture', seeded.sign);
    await ctx.addInitScript(
      ({ relayUrl, pubkey, language }) => {
        Object.defineProperty(window, 'SharedWorker', { value: undefined });
        const put = (key, value) => {
          if (!localStorage.getItem(`lkjstr:${key}`))
            localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        };
        const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
        const layout = {
          type: 'split',
          dir: 'row',
          id: 'fixture',
          sizes: [0.37, 0.33, 0.3],
          children: [
            pane('a', ['global', 'compose', 'docs']),
            pane('b', ['global~2', 'media']),
            pane('c', ['global~3']),
          ],
        };
        for (const key of ['', pubkey])
          put(`relays:${key}`, [{ url: relayUrl, read: true, write: true, search: true }]);
        put('layout:guest', layout);
        put('layout:main', layout);
        put('settings', { language, closeClicks: 1 });
        put('migration', 'owner-audit-1');
        window.nostr = {
          getPublicKey: async () => pubkey,
          signEvent: (value) => window.signFixture(value),
        };
      },
      { relayUrl, pubkey: seeded.pubkey, language },
    );
    await ctx.addInitScript(watchResources);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(base);
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    for (const id of ['a', 'b', 'c'])
      await page.locator(`[data-pane="${id}"] .note[data-note="${seeded.own}"]`).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.pane .note').length >= 42);
    return { ctx, page, errors };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}

function watchResources() {
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  const watched = new Set(['pointerdown', 'click', 'wheel', 'scroll', 'resize', 'blur']);
  const lists = new Map();
  const watch = (target, args, adding) => {
    if ((target !== window && target !== window.visualViewport) || !watched.has(args[0])) return;
    const capture = args[2] === true || !!args[2]?.capture;
    const key = `${target === window ? 'window' : 'viewport'}:${args[0]}:${capture}`;
    const callbacks = lists.get(key) ?? new Set();
    lists.set(key, callbacks);
    if (adding) callbacks.add(args[1]);
    else callbacks.delete(args[1]);
  };
  EventTarget.prototype.addEventListener = function (...args) {
    watch(this, args, true);
    return Reflect.apply(add, this, args);
  };
  EventTarget.prototype.removeEventListener = function (...args) {
    watch(this, args, false);
    return Reflect.apply(remove, this, args);
  };
  const timers = new Set();
  for (const repeats of [false, true]) {
    const schedule = repeats ? 'setInterval' : 'setTimeout';
    const cancel = repeats ? 'clearInterval' : 'clearTimeout';
    const original = window[schedule].bind(window);
    const clear = window[cancel].bind(window);
    window[schedule] = (callback, delay, ...args) => {
      if (typeof callback !== 'function') return original(callback, delay, ...args);
      const id = original(
        (...values) => {
          if (!repeats) timers.delete(id);
          callback(...values);
        },
        delay,
        ...args,
      );
      timers.add(id);
      return id;
    };
    window[cancel] = (id) => (timers.delete(id), clear(id));
  }
  window.hintResources = () => ({
    listeners: [...lists.values()].reduce((sum, list) => sum + list.size, 0),
    timers: timers.size,
  });
}

export async function checkIdle(page) {
  const { before, during, after } = await page.evaluate(() => {
    const key = (name, code) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: name, code, cancelable: true }));
    const before = window.hintResources();
    key('f', 'KeyF');
    const during = window.hintResources();
    key('Escape', 'Escape');
    return { before, during, after: window.hintResources() };
  });
  assert.ok(
    during.listeners > before.listeners,
    'the live session installed cancellation listeners',
  );
  assert.deepEqual(after, before, 'all hints listeners and timers released');
  assert.equal(during.timers, before.timers, 'hint mode starts no timer');
  return before;
}

export async function probeAnchors(page) {
  await page.evaluate(() => {
    const add = (id, pane, x, y, tag = 'button') => {
      const el = document.createElement(tag);
      el.dataset.probe = id;
      el.style.cssText = `position:fixed;z-index:6;left:${x}px;top:${y}px;width:54px;height:30px;`;
      el.textContent = id;
      pane.append(el);
      return el;
    };
    const [a, b, c] = [...document.querySelectorAll('.pane')];
    const { left, top, right } = a.getBoundingClientRect();
    const x = left + 175;
    const y = top + 71;
    add('first', a, x, y);
    add('same-line', a, x + 78, y);
    add('next-line', a, x, y + 63);
    const card = add('card', a, x, y + 133, 'a');
    card.href = '#card';
    const inside = document.createElement('button');
    inside.dataset.probe = 'inside';
    inside.textContent = 'in';
    inside.style.cssText = 'position:absolute;left:28px;top:0;width:24px;height:24px';
    card.append(inside);
    add('disabled', a, x, y + 186).disabled = true;
    add('inert', a, x, y + 239).inert = true;
    add('aria-hidden', a, x, y + 292).setAttribute('aria-hidden', 'true');
    const covered = add('covered', a, x, y + 345);
    add('cover', a, x, y + 345, 'div').style.background = 'var(--bg)';
    covered.addEventListener('click', () => {
      throw new Error('covered target activated');
    });
    add('out-of-tile', a, right + 85, y + 401);
    add('offscreen', a, x, innerHeight + 16);
    add('second-tile', b, b.getBoundingClientRect().left + 175, y - 12);
    add('third-tile', c, c.getBoundingClientRect().left + 175, y - 16);
    document.querySelector('[data-probe="first"]').addEventListener('click', (e) => {
      e.currentTarget.dataset.times = String(Number(e.currentTarget.dataset.times ?? '0') + 1);
    });
  });
}

export async function measureHints(page) {
  const samples = await page.evaluate(async () => {
    const paint = (type, code) =>
      new Promise((done) => {
        const start = performance.now();
        document.activeElement.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: type,
            code,
            bubbles: true,
            cancelable: true,
          }),
        );
        requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - start)));
      });
    const samples = [];
    for (let i = 0; i < 20; i++) {
      const initial = await paint('f', 'KeyF');
      const count = document.querySelectorAll('.link-hint').length;
      if (count < 20) throw new Error(`dense fixture produced ${count} hints`);
      const narrowed = await paint('s', 'KeyS');
      const left = document.querySelectorAll('.link-hint:not([hidden])').length;
      if (!left || left >= count)
        throw new Error('expected one-letter narrowing to leave fewer hints');
      await paint('Escape', 'Escape');
      samples.push({ initial, narrowed, count, left });
    }
    return samples;
  });
  const median = (which) => {
    const xs = samples.map((x) => x[which]).sort((a, b) => a - b);
    return Math.round((xs[9] + xs[10]) * 5) / 10;
  };
  return {
    initialMs: median('initial'),
    narrowedMs: median('narrowed'),
    targets: samples[0].count,
    afterLetter: samples[0].left,
    samples,
  };
}

export async function labelFor(target, tolerance = 26) {
  return target.evaluate((el, max) => {
    const { top, left } = el.getBoundingClientRect();
    const scope = el.closest('.pane, [role="menu"], dialog, .bar')?.getBoundingClientRect();
    const x = Math.max(scope?.left ?? 0, left - 2);
    const y = Math.max(scope?.top ?? 0, top - 2);
    const near = [...document.querySelectorAll('.link-hint:not([hidden])')]
      .map((pill) => ({ code: pill.textContent, rect: pill.getBoundingClientRect() }))
      .filter(({ rect }) => Math.abs(rect.top - y) <= 1 && Math.abs(rect.left - x) <= max)
      .sort((a, b) => Math.abs(a.rect.left - x) - Math.abs(b.rect.left - x));
    return near[0]?.code ?? null;
  }, tolerance);
}

export async function activateHint(target) {
  const code = await labelFor(target);
  assert.ok(code, `missing label for ${target}`);
  for (const letter of code.toLowerCase()) await target.page().keyboard.press(letter);
  await target.page().locator('.link-hints').waitFor({ state: 'detached' });
}
