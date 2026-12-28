import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const baseline = process.argv.includes('--baseline');
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;
try {
  const [data] = await once(server.stdout, 'data');
  const base = String(data).trim();
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  const failures = [];
  for (const width of [390, 1440]) {
    for (const kind of ['home', 'activity', 'notifications', 'profile']) {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      try {
        await context.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204 }),
        );
        await context.routeWebSocket('**/*', (s) => s.close());
        await context.addInitScript((kind) => {
          const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
          put('mock', { live: false });
          put('layout:main', { type: 'pane', id: 'menu-test', tabs: [kind], active: kind });
          const pubkey = Array.from({ length: 64 }, (_, i) =>
            ((7 + i * 13 + ((4 * i) % 11)) % 16).toString(16),
          ).join('');
          put('view:main1:profile', { pubkey });
          // Drive the actual UI from the mock Worker's projected rows. Only the selected
          // feed's subsequent replies are intercepted, not account or other traffic.
          const Native = window.Worker;
          const fixture = { requests: new Map(), snapshots: new Map(), frozen: false };
          window.menuFixture = fixture;
          window.Worker = class extends Native {
            constructor(...args) {
              super(...args);
              // Only the engine: the translation Worker (Settings lists stored models) must not take its place.
              if (args[1]?.name !== 'lava89-engine') return;
              fixture.worker = this;
              this.addEventListener('message', (event) => {
                if (!event.isTrusted) return;
                const m = event.data;
                const q = fixture.requests.get(m.sub ?? m.req);
                if (!q || (q.source !== kind && !(kind === 'activity' && q.kind === 'following')))
                  return;
                if (m.t === 'rows' || (m.t === 'activity' && m.window)) {
                  if (fixture.frozen) {
                    event.stopImmediatePropagation();
                    return;
                  }
                  if (m.rows.length) fixture.snapshots.set(m.sub ?? m.req, m);
                  if (kind === 'activity') {
                    // Leave the finite mock read open so the fixture can deliver later snapshots.
                    event.stopImmediatePropagation();
                    this.dispatchEvent(
                      new MessageEvent('message', { data: { ...m, pending: true } }),
                    );
                  }
                } else if (fixture.frozen && ['patch', 'fresh'].includes(m.t)) {
                  event.stopImmediatePropagation();
                }
              });
            }
            postMessage(m, ...args) {
              if (m.t === 'open' || m.t === 'activity') {
                fixture.requests.set(m.sub ?? m.req, m.query);
                if (kind === 'activity' && m.query.kind === 'following')
                  fixture.activityReq = m.req;
              }
              return super.postMessage(m, ...args);
            }
          };
          fixture.send = (data) =>
            fixture.worker.dispatchEvent(new MessageEvent('message', { data }));
        }, kind);
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(base);
        const view = page.locator(`.view[data-kind="${kind}"]:visible`);
        const selector =
          kind === 'home' || kind === 'profile'
            ? 'button.a-more'
            : 'button.actx-more[data-act]:not(.off):not([data-act=""])';
        await view.locator(selector).first().waitFor();
        // Hold a real fixture row several rows down so prepend requires scroll compensation.
        const target = view
          .locator(selector)
          .nth(Math.min(3, (await view.locator(selector).count()) - 1));
        await target.scrollIntoViewIfNeeded();
        await target.evaluate((anchor) => {
          const view = anchor.closest('.view');
          view.scrollTop +=
            anchor.getBoundingClientRect().top - view.getBoundingClientRect().top - 240;
        });
        await page.waitForTimeout(450);
        const info = await target.evaluate((anchor) => {
          const f = window.menuFixture;
          const row = anchor.closest('[data-key]');
          const key = row.dataset.key;
          const snapshot = [...f.snapshots.values()]
            .reverse()
            .find((m) => m.rows.some((r) => r.key === key));
          if (!snapshot) throw Error(`no mock snapshot for ${key}`);
          f.frozen = true;
          f.snapshot = snapshot;
          f.rows = [...snapshot.rows];
          f.key = key;
          f.name = (a) =>
            a.dataset.act ||
            a.closest('.ref-acts')?.dataset.ref ||
            a.closest('[data-note]')?.dataset.note;
          f.identity = f.name(anchor);
          f.selector = anchor.classList.contains('a-more') ? 'button.a-more' : 'button.actx-more';
          // A reply row also holds the ⋯ of the note it answers, so the row's own place says which one this is.
          const place = [...row.querySelectorAll(f.selector)].indexOf(anchor);
          return { key, identity: f.identity, selector: f.selector, place };
        });
        const owner = view.locator(`[data-key="${info.key}"]`);
        // A grouped notification can have more than one act control in the same row.
        // Open the exact act/note whose identity the check recorded, not its first sibling.
        const exact =
          info.selector === 'button.actx-more'
            ? owner.locator(`${info.selector}[data-act="${info.identity}"]`)
            : owner.locator(info.selector).nth(info.place);
        let button = exact.filter({ visible: true });
        const menu = page.locator('.menu[role="menu"]');
        const open = async () => {
          await button.click();
          await menu.waitFor();
          await page.keyboard.press('ArrowDown');
          assert(
            await page.evaluate(() => {
              window.menuFixture.focus = document.activeElement;
              window.menuFixture.menu = document.querySelector('.menu[role="menu"]');
              return window.menuFixture.menu.contains(document.activeElement);
            }),
            'keyboard did not enter menu',
          );
          await page.waitForTimeout(60);
        };
        const check = async (phase) => {
          const result = await page.evaluate(() => {
            const f = window.menuFixture;
            const menu = document.querySelector('.menu[role="menu"]');
            const row = document.querySelector(`[data-key="${CSS.escape(f.key)}"]`);
            const anchor = [...(row?.querySelectorAll(f.selector) ?? [])].find(
              (a) => f.name(a) === f.identity,
            );
            if (!menu || !anchor) return { menu: !!menu, anchor: !!anchor };
            const a = anchor.getBoundingClientRect(),
              m = menu.getBoundingClientRect();
            return {
              menu: menu === f.menu,
              focus: document.activeElement === f.focus,
              anchored:
                Math.abs(m.top - Math.max(4, a.top - m.height - 2)) < 3 ||
                Math.abs(m.top - a.bottom - 2) < 3,
              identity: !!anchor,
            };
          });
          const ok = result.menu && result.focus && result.anchored && result.identity;
          console.log(width, kind, phase, JSON.stringify(result));
          if (!ok) {
            failures.push(`${width} ${kind} ${phase}`);
            if (baseline) {
              if (await menu.count()) await page.keyboard.press('Escape');
              await open();
            }
          }
        };
        const change = async (phase) => {
          const changedKey = await page.evaluate((phase) => {
            const f = window.menuFixture;
            const { snapshot, rows, key } = f;
            const i = rows.findIndex((r) => r.key === key);
            const other = rows.find((r) => r.key !== key && r.kind === rows[i].kind);
            if (!other) throw Error('need another row');
            const clone = (r, suffix) => ({
              ...structuredClone(r),
              key: `${r.key}:menu-${suffix}`,
              ...(r.id ? { id: 'f'.repeat(60) + suffix.padStart(4, '0') } : {}),
            });
            const changed = (r, body) => {
              r = structuredClone(r);
              const note = r.kind === 'note' ? r : r.source || r.note;
              if (note) {
                note.counts.replies += 1;
                if (body)
                  note.segments = [{ k: 'text', text: 'Updated note body for the menu test.' }];
              }
              if (r.acts?.[0]?.counts) r.acts[0].counts.reactions += 1;
              if (!note && !r.acts?.[0]?.counts) r.others = (r.others || 0) + 1;
              if (body && r.kind === 'following') r.others++;
              return r;
            };
            let ops;
            let changedKey;
            if (phase === 'above') {
              const added = clone(other, '0001');
              const head = rows.findIndex((r) => r.kind !== 'profile');
              const before = rows[head].key;
              changedKey = added.key;
              rows.splice(head, 0, added);
              ops = [{ op: 'insert', before, rows: [added] }];
            } else if (phase === 'below') {
              const added = clone(other, '0002');
              changedKey = added.key;
              rows.push(added);
              ops = [{ op: 'insert', before: null, rows: [added] }];
            } else if (phase === 'other' || phase === 'self') {
              const index = phase === 'self' ? i : rows.indexOf(other);
              changedKey = rows[index].key;
              const node = document.querySelector(`[data-key="${CSS.escape(changedKey)}"]`);
              f.updated = { node, text: node.textContent };
              rows[index] = changed(rows[index], phase === 'self');
              ops = [{ op: 'update', row: rows[index] }];
            } else if (phase === 'mute' || phase === 'restore') {
              changedKey = key;
              if (phase === 'mute') {
                f.unmuted = rows[i];
                rows[i] = { ...rows[i], hidden: { reason: 'muted-person' } };
              } else rows[i] = f.unmuted;
              ops = [{ op: 'update', row: rows[i] }];
            } else {
              changedKey = key;
              rows.splice(i, 1);
              ops = [{ op: 'remove', key }];
            }
            if (snapshot.t === 'activity')
              f.send({ ...snapshot, req: f.activityReq, rows, pending: true });
            else if (phase === 'below') f.send({ ...snapshot, rows });
            else f.send({ t: 'patch', sub: snapshot.sub, ops });
            return changedKey;
          }, phase);
          await page.waitForTimeout(180);
          const changedRow = view.locator(`[data-key="${changedKey}"]`);
          if (phase === 'remove') await changedRow.waitFor({ state: 'detached' });
          else await changedRow.waitFor({ state: 'attached' });
          if (phase === 'self' || phase === 'other') {
            assert(
              await changedRow.evaluate((node) => {
                const old = window.menuFixture.updated;
                return node !== old.node || node.textContent !== old.text;
              }),
              `${width} ${kind} ${phase}: update did not reach the rendered row`,
            );
          }
        };
        await open();
        for (const phase of ['above', 'below', 'other', 'self']) {
          await change(phase);
          await check(phase);
        }
        if (!baseline) {
          if (kind === 'home' || kind === 'profile') {
            await change('mute');
            await owner.locator('.hline').waitFor();
            await menu.waitFor({ state: 'detached' });
            await change('restore');
            await page.waitForTimeout(450); // the restored row settles before a hand could reach it
            await open();
          }
          // Deliver deletion before scrolling changes the finite activity read's generation.
          await change('remove');
          await menu.waitFor({ state: 'detached' });
          await page.waitForTimeout(450);
          // Any row drawn now, named by its key: the list drops far rows while it scrolls.
          const pick = async () => {
            const key = await view.locator(`[data-key]:has(${selector})`).evaluateAll((rows) => {
              const shown = rows.filter((r) => r.getBoundingClientRect().bottom > 0);
              return shown[Math.min(1, shown.length - 1)].dataset.key;
            });
            button = view.locator(`[data-key="${key}"]`).locator(selector).last();
          };
          await pick();
          await open();
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'detached' });
          await open();
          await page.mouse.click(2, 2);
          await menu.waitFor({ state: 'detached' });
          await open();
          await menu.getByRole('menuitem', { name: 'Copy link', exact: true }).focus();
          await page.keyboard.press('Enter');
          await menu.waitFor({ state: 'detached' });
          await open();
          const box = await view.boundingBox();
          await page.mouse.move(box.x + 3, box.y + 4);
          await page.mouse.wheel(0, 1000);
          await menu.waitFor({ state: 'detached' });
          await page.waitForTimeout(450);
          await pick();
          await open();
          // A list that scrolls by itself closes nothing (owner Post 435251): only a hand does, as above.
          await view.evaluate((node) => {
            node.scrollTop += node.scrollTop > 10 ? -9 : 9;
          });
          await page.waitForTimeout(200);
          assert.equal(
            await menu.count(),
            1,
            `${width} ${kind}: the list's own scroll closed the menu`,
          );
        }
      } finally {
        await context.close();
      }
    }
  }
  if (baseline) assert(failures.length, 'baseline unexpectedly retained every menu');
  else assert.deepEqual(failures, []);
  console.log(baseline ? `baseline failures: ${failures.join(', ')}` : 'ok menu keep browser');
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
process.exit(0);
