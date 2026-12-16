// Home's older pages on a slow phone (Post 159824). After a reload Home's head resumes from the cache, and the next
// page must read below what that head still owes. Read from the head's newest arrival, it fetched the newest page
// again, took its own cursor for the end and said "Couldn't load older notes" at once; Retry did the same.
import { writeFile } from 'node:fs/promises';
import { smokePath } from './smoke-output.ts';
import { commitRailHistory, verifiedRecord } from './smoke-rail-history.mjs';
import { installExtension } from './smoke-visitors.mjs';

const widths = [390, 1440];
const RATE = 6; // Chrome's mid-range phone preset; the stall needed the slow page from the first load on
const SETTLE_MS = 8000; // under a second unthrottled, scaled by the throttle with room for a loaded host
const ROUNDS = 4;
const DAY = 86400;
const nameFor = (width) =>
  `an open-edge press on a ${RATE}x-throttled Home loads older notes to the earliest at ${width}px`;
export const olderPageCheckNames = widths.map(nameFor);

async function archive(sign, pubkey) {
  const newest = Math.floor(Date.now() / 1000) - 120;
  const notes = [];
  const add = async (offset, content) =>
    notes.push(await sign({ pubkey, kind: 1, created_at: newest - offset, content, tags: [] }));
  for (let i = 0; i < 500; i++) await add(i * 60, `Dense ${i}`); // eight hours
  for (let i = 0; i < 200; i++) await add(DAY + i * 3 * 3600, `Weeks ${i}`); // 25 days
  for (let i = 0; i < 120; i++) await add(40 * DAY + i * 15 * DAY, `Years ${i}`); // five years
  return notes;
}

function state() {
  const view = document.querySelector('.pane.cur .view[data-kind="home"]');
  const rail = view?.querySelector('.time-rail');
  const box = rail?.getBoundingClientRect();
  const grip = rail?.querySelector('.time-grip')?.getBoundingClientRect();
  const line = rail?.querySelector('.time-hover');
  const history = view?.querySelector('.feed-history');
  const top = view?.getBoundingClientRect().top ?? 0;
  const row = [...(view?.querySelectorAll('[data-key]') ?? [])].find(
    (node) => node.getBoundingClientRect().bottom > top + 1 && node.querySelector('time'),
  );
  return {
    rail: box && { x: box.x, y: box.y, w: box.width, h: box.height },
    grip: grip && grip.top + grip.height / 2,
    open: Boolean(rail?.classList.contains('open-end')),
    line: Boolean(line && !line.hidden),
    phase: history && !history.hidden ? history.dataset.phase : null,
    top: row?.textContent?.match(/(Dense|Weeks|Years) \d+/)?.[0] ?? null,
    years: [...(rail?.querySelectorAll('.time-year') ?? [])].map((y) => y.textContent).join(),
  };
}
// How far back a row's note is: later rows of the archive are older.
const ages = { Dense: 0, Weeks: 500, Years: 700 };
const age = (top) => {
  const [word, n] = top?.split(' ') ?? [];
  return word in ages ? ages[word] + Number(n) : -1;
};

// The press is made on a settled rail: the map and grip of the last answer stay put for a second.
async function quiet(page) {
  let last = '';
  for (let still = 0, tries = 0; still < 4 && tries < 60; tries++) {
    const now = JSON.stringify(await page.evaluate(state));
    still = now === last ? still + 1 : 0;
    last = now;
    await page.waitForTimeout(250);
  }
}

async function pointer(page, touch) {
  if (!touch)
    return {
      down: (p) => page.mouse.move(p.x, p.y).then(() => page.mouse.down()),
      move: (p) => page.mouse.move(p.x, p.y),
      up: () => page.mouse.up(),
    };
  const cdp = await page.context().newCDPSession(page);
  const send = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    down: (p) => send('touchStart', p),
    move: (p) => send('touchMove', p),
    up: () => send('touchEnd'),
  };
}

// Press the grip and drag it past the open lower edge, then watch until older rows or the earliest note settle.
async function press(page, input, touch, round) {
  await quiet(page);
  const before = await page.evaluate(state);
  if (!before.open) return;
  const x = before.rail.x + before.rail.w - 8;
  const edge = before.rail.y + before.rail.h + 20; // the drag clamps to the edge
  await input.down({ x, y: before.grip });
  for (let i = 1; i <= 6; i++) {
    await input.move({ x, y: Math.round(before.grip + ((edge - before.grip) * i) / 6) });
    await page.waitForTimeout(30);
  }
  await input.up();
  if (!touch) await page.mouse.move(before.rail.x - 200, before.rail.y + 300);
  const start = Date.now();
  let now = before;
  let lines = 0;
  let settled = false;
  while (Date.now() - start < SETTLE_MS) {
    now = await page.evaluate(state);
    lines += now.line ? 1 : 0;
    // Older rows drawn with nothing pending, or the earliest note said with the rail closed.
    settled =
      (now.phase === 'end' && !now.open) || (now.phase === null && age(now.top) > age(before.top));
    if (settled || now.phase === 'failed') break;
    await page.waitForTimeout(100);
  }
  const { top, phase, open, years } = now;
  return {
    round,
    before: before.top,
    top,
    phase,
    open,
    years,
    settled,
    lines,
    ms: Date.now() - start,
  };
}

async function visit({ browser, base, relayUrl, pubkey, sign, errors, notes }, width) {
  const touch = width === 390;
  const ctx = await browser.newContext({
    viewport: { width, height: touch ? 844 : 900 },
    hasTouch: touch,
    isMobile: touch,
    locale: 'en-US',
  });
  const rounds = [];
  let error, end;
  try {
    await ctx.exposeFunction('fixtureSign', sign);
    const relay = `${relayUrl}/older-pages`;
    await installExtension(ctx, relay, pubkey, errors, async (operation, peer, data) => {
      const reply = await sign({ fixtureCrypto: { pubkey, operation, peer, data } });
      return reply.value;
    });
    await ctx.addInitScript((touch) => {
      if (location.protocol !== 'http:' || localStorage.getItem('lkjstr:layout:main')) return;
      const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      const children = [pane('left', ['home', 'docs']), pane('right', ['settings', 'stats'])];
      const split = { type: 'split', id: 'older', dir: touch ? 'col' : 'row', sizes: [0.6, 0.4] };
      localStorage.setItem('lkjstr:layout:guest', JSON.stringify(pane('guest', ['docs'])));
      localStorage.setItem('lkjstr:layout:main', JSON.stringify({ ...split, children }));
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en' }));
    }, touch);
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
    await page.goto(base);
    await page.locator('.acct.out').click({ timeout: 20000 });
    await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out) .av').waitFor({ timeout: 20000 });
    await page
      .locator('.tab[data-view="home"]')
      .first()
      .click({ position: { x: 8, y: 10 } });
    await page.locator('.view[data-kind="home"]:visible .note').first().waitFor({ timeout: 30000 });
    await commitRailHistory(page, notes.map(verifiedRecord));
    await page.reload();
    const openRail = '.view[data-kind="home"] .time-rail.open-end .time-year';
    await page.locator(openRail).first().waitFor({ state: 'attached', timeout: 60000 });
    const input = await pointer(page, touch);
    for (let round = 0; round < ROUNDS; round++) {
      const result = await press(page, input, touch, round);
      if (!result) break;
      rounds.push(result);
      if (!result.settled) break;
    }
    // The earliest note is said in the flow, under the last note: where the reader scrolls next.
    const home = '.pane.cur .view[data-kind="home"]';
    await page.locator(home).evaluate((el) => el.scrollTo(0, el.scrollHeight));
    end = await page
      .locator(`${home} .feed-history[data-phase="end"]`)
      .waitFor({ timeout: SETTLE_MS })
      .then(() => true)
      .catch(() => false);
  } catch (failure) {
    error = String(failure);
  } finally {
    await ctx.close();
  }
  const ok =
    !error &&
    end &&
    rounds.length > 0 &&
    rounds.every((r) => r.settled && r.lines === 0) &&
    !rounds.at(-1).open;
  return { width, ok, error, end, rounds };
}

export async function olderPageChecks(options) {
  const notes = await archive(options.sign, options.pubkey);
  for (const note of notes) options.olderPagesFake.add(note);
  const captures = await Promise.all(widths.map((width) => visit({ ...options, notes }, width)));
  await writeFile(smokePath('older-pages.json'), JSON.stringify({ rate: RATE, captures }, null, 2));
  await options.observe(captures.map(({ width, ok }) => [nameFor(width), ok]));
}
