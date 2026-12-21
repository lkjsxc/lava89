import assert from 'node:assert/strict';

export async function checkBudgets(page, url, id) {
  const result = await page.evaluate(async ({ url, id }) => {
    const bad = createClient({ relays: [], budgets: { maxRelays: 65 } });
    const rejected = await bad.ready.then(() => false, () => true);
    await bad.close();
    const c = createClient({ relays: [], budgets: {
      queryBytes: 1500, maxPending: 1, verificationBytes: 0, dedupBytes: 8192, maxRelays: 1,
    } });
    const subs = Array.from({ length: 40 }, () => c.subscribe(
      Array.from({ length: 9 }, () => ({ limit: 0 })), { onEvent() {} }
    ));
    await Promise.all(subs.map(s => s.ready));
    for (const sub of subs) sub.close();
    const first = c.setRelays([url, url]);
    const busy = await c.setRelays([]).then(() => false, e => e.message);
    await first;
    const over = await c.queryDetailed({ kinds: [1] }, { maxEvents: 5000 });
    const next = await c.query({ ids: [id] });
    await c.close();
    return { rejected, busy, size: over.events.length, cause: over.relays[0].cause,
      ids: next.map(e => e.id), resources: resourceCounts() };
  }, { url, id });
  assert.deepEqual(result, {
    rejected: true, busy: 'request-limit', size: 1, cause: 'event-cap',
    ids: [id], resources: { workers: 0, timers: 0 },
  });
}
