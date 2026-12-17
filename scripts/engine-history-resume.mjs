// Restore a held Home interval, then observe the first older request on the wire.
import { isDeepStrictEqual } from 'node:util';
import { fakeRelay } from './browser-relay.mjs';

export function resumedHistory({ events, pubkey }, reads) {
  const relay = fakeRelay();
  for (const event of events.toReversed()) relay.add(event);
  const olderPage = Promise.withResolvers();
  let connections = 0;
  function route(socket) {
    const connection = ++connections;
    const pending = new Map();
    relay.route({
      onClose: fn => socket.on('close', fn),
      onMessage: fn => socket.on('message', raw => {
        const [type, sub, ...filters] = JSON.parse(raw);
        if (type === 'REQ') {
          const filter = filters.find(f => f.kinds?.includes(1) && f.authors?.includes(pubkey));
          if (filter && reads.length < 16) {
            const read = { connection, sub, filter, ids: [], times: [], eose: false };
            pending.set(sub, read);
            reads.push(read);
          }
        } else pending.delete(sub);
        fn(raw);
      }),
      send(raw) {
        const [type, sub, event] = JSON.parse(raw);
        const read = pending.get(sub);
        if (read && type === 'EVENT') {
          read.ids.push(event.id);
          read.times.push(event.created_at);
        } else if (read && type === 'EOSE') {
          read.eose = true;
          if (read.filter.until !== undefined) olderPage.resolve(read);
          pending.delete(sub);
        }
        socket.send(raw);
      },
    });
  }
  async function seed(page, origin) {
    // Let the real Worker create the schema before restoring signed fixture rows.
    await page.evaluate(() => {
      window.initialized = false;
      const worker = new Worker('/worker.js', { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data.t !== 'ready') return;
        worker.terminate();
        window.initialized = true;
      };
    });
    await page.waitForFunction(() => window.initialized, null, { timeout: 15000 });
    const url = origin.replace('http:', 'ws:') + '/b';
    const cached = events.filter(e => e.created_at >= 499 && e.created_at <= 914);
    await page.evaluate(seedHistory, { cached, url, pubkey });
  }
  async function checkPage(page, check) {
    let timer, older;
    try {
      older = await Promise.race([olderPage.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('no older Home EOSE')), 15000);
      })]);
    } finally { clearTimeout(timer); }
    const head = reads[0];
    const expected = events.filter(e => e.created_at <= 499 && e.created_at >= 300).map(e => e.id);
    const exact = expected.length === 200 && isDeepStrictEqual(older.ids, expected);
    const expectedHead = events.filter(e => e.created_at >= 912).map(e => e.id);
    check('same connection resumes with all 89 signed head IDs', head?.filter.since === 912 &&
      head.filter.limit === 200 && head.eose && head.connection === older.connection &&
      expectedHead.length === 89 && isDeepStrictEqual(head.ids, expectedHead));
    check('first older Home request continues at 499', older.filter.until === 499 && older.filter.limit === 200, older.filter);
    check('relay delivers exactly the signed IDs at seconds 499 through 300', older.eose && exact,
      { count: older.ids.length, first: older.times[0], last: older.times.at(-1) });
    if (older.filter.until !== 499 || !exact) return;
    await page.waitForFunction(id => window.rows.some(r => r.key === id), expected.at(-1), { timeout: 15000 });
    const rows = await page.evaluate(() => window.rows.map(r => r.key));
    const start = rows.indexOf(expected[0]);
    check('Worker admits the ordered page across the cached boundary', start >= 0 &&
      isDeepStrictEqual(rows.slice(start, start + expected.length), expected));
  }
  return { route, seed, checkPage };
}

async function seedHistory({ cached, url, pubkey }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('lkjstr-wasm');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction(['events', 'kv'], 'readwrite');
  db.close();
  const rows = tx.objectStore('events');
  for (const event of cached) rows.put({ id: event.id, created_at: event.created_at, raw: JSON.stringify(event) });
  // Each page includes its oldest second again at the next cursor.
  const pages = [[897, 914], [698, 897], [499, 698]].map(([low, high]) => ({
    relay: url, at: 1_050_000, range: [low + 1, high + 1],
    filter: { authors: [pubkey], kinds: [1, 6, 30023], limit: 200, until: high },
    ids: cached.filter(e => low <= e.created_at && e.created_at <= high).map(e => [e.id, e.created_at]),
  }));
  tx.objectStore('kv').put(JSON.stringify(pages), 'answered-pages-v1');
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
