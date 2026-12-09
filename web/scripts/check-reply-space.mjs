// Exercise actual mock Worker updates, including a parent resolving above the reading position.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;
try {
  const base = String((await once(server.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME || chromium.executablePath(),
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      hasTouch: width < 600,
      serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', (r) =>
        r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204 }),
      );
      await context.routeWebSocket('**/*', (s) => s.close());
      await context.addInitScript(() => {
        localStorage.setItem('lkjstr:mock', '{"live":false}');
        if (!localStorage.getItem('lkjstr:layout:main'))
          localStorage.setItem(
            'lkjstr:layout:main',
            JSON.stringify({
              type: 'pane',
              id: 'space',
              tabs: ['home', 'notifications'],
              active: 'home',
            }),
          );
        const Native = window.Worker;
        const f = { queries: new Map(), snapshots: new Map(), frozen: false };
        window.replyFixture = f;
        window.Worker = class extends Native {
          constructor(...args) {
            super(...args);
            // Only the engine: the translation Worker (Settings lists stored models) must not take its place.
            if (args[1]?.name !== 'lava89-engine') return;
            f.worker = this;
            this.addEventListener('message', (e) => {
              if (!e.isTrusted || f.queries.get(e.data.sub)?.source !== 'home') return;
              if (f.frozen && ['rows', 'patch', 'fresh'].includes(e.data.t)) {
                e.stopImmediatePropagation();
                return;
              }
              if (e.data.t === 'rows' && e.data.rows.length) f.snapshots.set(e.data.sub, e.data);
            });
          }
          postMessage(m, ...args) {
            if (m.t === 'open') f.queries.set(m.sub, m.query);
            return super.postMessage(m, ...args);
          }
        };
        f.send = (data) => f.worker.dispatchEvent(new MessageEvent('message', { data }));
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.goto(base);
      const home = page.locator('.view[data-kind="home"]:visible');
      const reply = home.locator('.list > .note[data-note^="00002649"]:has(> .rparent)');
      await reply.waitFor();
      await reply.scrollIntoViewIfNeeded();
      const spacing = await reply.evaluate((n) => {
        const box = (x) => x.getBoundingClientRect();
        const p = n.querySelector(':scope > .rparent');
        const face = box(p.querySelector('.av'));
        const rp = getComputedStyle(p, '::before');
        const face2 = box(n.querySelector(':scope > .nrow .av'));
        const line = box(p);
        const act = n.querySelector(':scope > .nrow .acts .act');
        const next = n.nextElementSibling;
        return {
          parentFace: face.width,
          replyFace: face2.width,
          lineStart: Math.round(line.top + Number.parseFloat(rp.top) - face.bottom),
          lineEnd: Math.round(face2.top - (line.bottom - Number.parseFloat(rp.bottom))),
          lineWidth: rp.width,
          gap: Math.round(
            box(n.querySelector(':scope > .nrow .nhead')).top -
              box(p.querySelector('.rptext')).bottom,
          ),
          notePadding: getComputedStyle(n).padding,
          nextPadding: next?.matches('.note:not(.hid)') ? getComputedStyle(next).padding : null,
          actHeight: getComputedStyle(act).height,
          actPadding: getComputedStyle(act).padding,
        };
      });
      assert.deepEqual(
        { ...spacing, nextPadding: undefined, actHeight: undefined, actPadding: undefined },
        {
          parentFace: 36,
          replyFace: 36,
          lineStart: 4,
          lineEnd: 4,
          lineWidth: '2px',
          gap: 22,
          notePadding: '17px 12px 12px',
          nextPadding: undefined,
          actHeight: undefined,
          actPadding: undefined,
        },
      );
      if (spacing.nextPadding) assert.equal(spacing.nextPadding, '17px 12px 12px');
      assert.equal(spacing.actHeight, width < 600 ? '40px' : '28px');
      assert.equal(spacing.actPadding, width < 600 ? '0px 5px' : '0px 7px');
      const between = await reply.evaluate((n) => {
        const previous = n.previousElementSibling;
        const acts = previous?.querySelector(':scope > .nrow .acts');
        const parent = n.querySelector(':scope > .rparent');
        return previous?.matches('.note:has(> .rparent)') && acts
          ? Math.round(parent.getBoundingClientRect().top - acts.getBoundingClientRect().bottom)
          : null;
      });
      assert.equal(between, 30);
      const missing = home.locator('.list > .note:has(> .rpline[data-state="missing"])').first();
      await missing.waitFor({ state: 'attached' });
      assert.deepEqual(
        await missing.evaluate((n) => [
          getComputedStyle(n).padding,
          getComputedStyle(n.querySelector(':scope > .rpline')).marginBottom,
        ]),
        ['17px 12px 12px', '4px'],
      );

      // Preserve compact quote and reaction panel styling (the CSS is identical in both themes).
      // A resolved Worker quote outside the viewport stays a lazy placeholder.
      // Bring the known resolved fixture's slot into the reading band before waiting for its card.
      const quoted = await page.waitForFunction(() => {
        for (const { rows } of window.replyFixture.snapshots.values()) {
          for (const row of rows) {
            const quote = row.quotes?.find((q) => q.state === 'ok' && !q.address);
            if (quote) return { key: row.key, id: quote.id };
          }
        }
        return null;
      });
      const { key, id } = await quoted.jsonValue();
      await quoted.dispose();
      const slot = home.locator(`[data-key="${key}"] [data-ref-slot="${id}"]`);
      await slot.scrollIntoViewIfNeeded();
      const quote = slot.locator('.quote:not(.muted):not(.qloading)');
      await quote.waitFor({ state: 'attached' });
      assert.deepEqual(
        await quote.evaluate((q) => [getComputedStyle(q).padding, getComputedStyle(q).margin]),
        ['7px 10px', '6px 0px 4px'],
      );
      const chip = home.locator('.reactors-toggle').first();
      await chip.scrollIntoViewIfNeeded();
      await chip.click();
      const panel = home.locator('.rpanel:not([hidden])').first();
      await panel.waitFor();
      assert.deepEqual(
        await panel.evaluate((p) => [getComputedStyle(p).padding, getComputedStyle(p).gap]),
        ['6px 8px', '6px'],
      );
      await chip.click();

      // Seat a known reply as the first partly visible note, with the chained reply just above it.
      await reply.scrollIntoViewIfNeeded();
      await reply.evaluate((n) => {
        const view = n.closest('.view');
        view.scrollTop += n.getBoundingClientRect().top - view.getBoundingClientRect().top + 3;
      });
      await page.waitForTimeout(450);
      const probe = () =>
        reply.evaluate((n) => ({
          key: n.dataset.key,
          off: n.getBoundingClientRect().top - n.closest('.view').getBoundingClientRect().top,
        }));
      const before = await probe();
      assert(Math.abs(before.off + 3) <= 1, JSON.stringify(before));
      const update = await reply.evaluate((n) => {
        const f = window.replyFixture;
        const key = n.dataset.key;
        const snapshot = [...f.snapshots.values()]
          .reverse()
          .find((s) => s.rows.some((r) => r.key === key));
        if (!snapshot) throw Error('missing Home snapshot');
        const rows = snapshot.rows;
        const index = rows.findIndex((r) => r.key === key);
        const parent = rows
          .slice(0, index)
          .reverse()
          .find((r) => r.kind === 'note' && r.replyTo?.state === 'ok');
        if (!parent) throw Error('no previous reply to resolve');
        f.frozen = true;
        f.snapshot = snapshot;
        f.parent = parent;
        const added = {
          ...structuredClone(rows[index]),
          id: 'f'.repeat(64),
          key: 'f'.repeat(64),
        };
        f.send({
          t: 'patch',
          sub: snapshot.sub,
          ops: [{ op: 'insert', before: rows[0].key, rows: [added] }],
        });
        return { added: added.key, prior: parent.key };
      });
      await home.locator(`[data-key="${update.added}"]`).waitFor({ state: 'attached' });
      const held = async (phase) => {
        await page.waitForTimeout(250);
        const after = await probe();
        assert.equal(after.key, before.key);
        assert(
          Math.abs(after.off - before.off) <= 1,
          `${width} ${phase}: ${JSON.stringify({ before, after })}`,
        );
      };
      await held('prepend');
      const prior = home.locator(`[data-key="${update.prior}"]`);
      await page.evaluate(() => {
        const f = window.replyFixture;
        f.send({
          t: 'patch',
          sub: f.snapshot.sub,
          ops: [
            {
              op: 'update',
              row: {
                ...f.parent,
                replyTo: { id: f.parent.replyTo.id, state: 'loading' },
              },
            },
          ],
        });
      });
      await prior.locator(':scope > .rpline[data-state="loading"]').waitFor({ state: 'attached' });
      await held('missing parent');
      await page.evaluate(() => {
        const f = window.replyFixture;
        f.send({ t: 'patch', sub: f.snapshot.sub, ops: [{ op: 'update', row: f.parent }] });
      });
      await prior.locator(':scope > .rparent').waitFor({ state: 'attached' });
      await held('late parent');
      // Reload the persisted position into the original mock snapshot, not the injected one.
      await page.waitForTimeout(400);
      await page.reload();
      await reply.waitFor();
      await page.waitForFunction(({ key, off }) => {
        const row = document.querySelector(
          `.view[data-kind="home"] [data-key="${CSS.escape(key)}"]`,
        );
        return (
          row &&
          Math.abs(
            row.getBoundingClientRect().top -
              row.closest('.view').getBoundingClientRect().top -
              off,
          ) <= 1
        );
      }, before);
      await held('reload');

      await page.locator('.pane.cur .tab[data-view="notifications"]').click();
      const notifications = page.locator('.view[data-kind="notifications"]:visible');
      const group = notifications.locator('.list > .notif').first();
      await group.waitFor({ state: 'attached' });
      assert.equal(await group.evaluate((n) => getComputedStyle(n).padding), '8px 12px');
      const nested = group.locator('.nsrc > .note').first();
      if (await nested.count())
        assert.equal(await nested.evaluate((n) => getComputedStyle(n).padding), '9px 12px 4px');
      await page.locator('.pane.cur .tab[data-view="home"]').click();
      await reply.locator(':scope > .rparent .rptext').click();
      const focus = page.locator('.view[data-kind="thread"]:visible .th-focus');
      await focus.waitFor();
      assert.equal(await focus.evaluate((n) => getComputedStyle(n).padding), '9px 12px 2px');
      assert.equal(await focus.locator('.rparent, .rpline').count(), 0);
      console.log(
        `ok reply space ${width}: geometry, compact contexts, prepend, late parent, reload`,
      );
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
process.exit(0);
