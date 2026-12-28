// Shared product checks: use real browser input and the ordinary Worker boundary.

import { mkdir } from 'node:fs/promises';
import { smokePath } from './smoke-output.ts';
export const view = (kind) => `.pane.cur .view[data-kind="${kind}"]:visible`;
export async function front(page, kind) {
  await page.locator(`.pane.cur .tab[data-view="${kind}"]`).click();
  await page.locator(view(kind)).waitFor();
}
export async function openTheirHomeFromProfile(page) {
  await page
    .locator('.view[data-kind="profile"]:visible .profile button.icon[aria-label]:has(.i)')
    .last()
    .click();
  await page.getByRole('menuitem', { name: /Their Home|この人のホーム/ }).click();
}
export async function probe(page, query) {
  const id = `wish-${Date.now()}-${Math.random()}`;
  await page.evaluate(
    ({ id, query }) => {
      window.wish.send({ t: 'open', sub: id, query });
      window.wish.send({ t: 'window', sub: id, anchor: 'top', before: 0, after: 60 });
    },
    { id, query },
  );
  await page.waitForFunction(
    (id) => window.wish.messages.some((m) => m.t === 'rows' && m.sub === id),
    id,
  );
  const rows = await page.evaluate(
    (id) => window.wish.messages.findLast((m) => m.t === 'rows' && m.sub === id).rows,
    id,
  );
  await page.evaluate((id) => window.wish.send({ t: 'close', sub: id }), id);
  return rows;
}
export async function slowly(page, field, text, check, name, update) {
  await field.fill('');
  const node = await field.elementHandle();
  let typed = '';
  for (const char of text) {
    typed += char;
    await field.pressSequentially(char);
    if (update) await update();
    await page.waitForTimeout(320);
    const value = await field.evaluate(
      (el, old) => ({
        same: el === old,
        value: el.value,
        caret: el.selectionStart,
        end: el.selectionEnd,
        focus: el === document.activeElement,
      }),
      node,
    );
    check(
      `${name}: ${typed.length} characters retain value, node and caret`,
      value.same &&
        value.value === typed &&
        value.caret === typed.length &&
        value.end === typed.length &&
        value.focus,
    );
  }
}
export async function seedWishes(ctx) {
  await ctx.addInitScript(() => {
    if (location.protocol !== 'http:') return;
    const pane = (tabs) => ({ type: 'pane', id: 'wish-pane', tabs, active: tabs[0] });
    if (!localStorage.getItem('lkjstr:layout:main')) {
      localStorage.setItem(
        'lkjstr:layout:main',
        JSON.stringify(pane(['global', 'notifications', 'compose', 'home', 'account', 'settings'])),
      );
      localStorage.setItem('lkjstr:layout:guest', JSON.stringify(pane(['global', 'account'])));
      // The wishes are about the filter row too, which a phone hides at first (smoke-phone-fields.ts has that).
      const settings = { theme: 'dark', language: 'en', filterRow: 'show' };
      localStorage.setItem('lkjstr:settings', JSON.stringify(settings));
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: true }));
    }
    window.wish = { messages: [], sources: {}, windows: {}, rowsSeen: {}, send() {} };
    const observe = (port) => {
      const post = port.postMessage.bind(port);
      port.postMessage = (m, ...rest) => {
        if (m.t === 'open') window.wish.sources[m.sub] = m.query.source;
        if (m.t === 'window')
          window.wish.windows[m.sub] = {
            anchor: m.anchor,
            before: m.before,
            after: m.after,
            rowsSeen: window.wish.rowsSeen[m.sub] ?? 0,
          };
        post(m, ...rest);
      };
      window.wish.send = (m) => post(m);
      port.addEventListener('message', ({ data }) => {
        if (data.t === 'rows')
          window.wish.rowsSeen[data.sub] = (window.wish.rowsSeen[data.sub] ?? 0) + 1;
        if (['rows', 'patch', 'fresh', 'accounts', 'ready'].includes(data.t)) {
          window.wish.messages.push(data);
          if (window.wish.messages.length > 200) window.wish.messages.shift();
        }
      });
    };
    const Worker = window.Worker;
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        // Only the engine: the translation Worker (Settings lists stored models) must not take its place.
        if (args[1]?.name !== 'lava89-engine') return;
        observe(this);
      }
    };
    if (window.SharedWorker) {
      const Shared = window.SharedWorker;
      window.SharedWorker = class extends Shared {
        constructor(...args) {
          super(...args);
          observe(this.port);
        }
      };
    }
  });
}
export async function wishShot(page, item, engine, width) {
  if (process.env.LKJSTR_SHOTS !== '1') return;
  await mkdir(smokePath('screens'), { recursive: true });
  await page.screenshot({ path: smokePath(`screens/wish-${item}-${engine}-${width}-dark.png`) });
}

export async function wishFailure(page, engine, width, error) {
  await page.screenshot({ path: smokePath(`wish-failure-${engine}-${width}.png`) });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    smokePath(`wish-failure-${engine}-${width}.txt`),
    await page.locator('body').innerText(),
  );
  writeFileSync(
    smokePath(`wish-state-${engine}-${width}.json`),
    JSON.stringify(
      await page.evaluate(() => ({
        lists: [...document.querySelectorAll('.view.feed')].map((el) => ({
          kind: el.dataset.kind,
          scroll: el.scrollTop,
          height: el.scrollHeight,
          rows: el.querySelector('.list').children.length,
          pill: el.querySelector('.fresh')?.textContent,
          hidden: el.querySelector('.fresh')?.hidden,
        })),
        sources: window.wish.sources,
        windows: window.wish.windows,
        rowsSeen: window.wish.rowsSeen,
        messages: window.wish.messages
          .filter((m) => window.wish.sources[m.sub] === 'notifications')
          .map((m) =>
            m.t === 'fresh'
              ? m
              : {
                  t: m.t,
                  sub: m.sub,
                  rows: m.rows?.map((r) => ({ key: r.key, at: r.at, unread: r.unread })),
                  atTop: m.atTop,
                  atBottom: m.atBottom,
                },
          ),
      })),
      null,
      2,
    ),
  );
  throw error;
}
