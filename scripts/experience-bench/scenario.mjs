import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { cpuDelta, cpuSampler, openBrowser, serveBuild, viewport } from './browser.mjs';
import { compareRows } from './fixture.mjs';
import { startRelay } from './relay.mjs';
import { hideTab, openCover, selectTab, showTab, transportTrace, wakeEvidence } from './wake.mjs';

const feed = '.view[data-kind="global"]';
const notes = '.list > .note[data-key]';
const ids = (events) => events.map(({ id }) => id);

export async function evidence(page) {
  return page.evaluate(({ feed, notes }) => {
    const el = document.querySelector(feed);
    if (!el) return { rows: [], reading: null, fresh: null };
    const rect = el.getBoundingClientRect();
    const nodes = [...el.querySelectorAll(notes)];
    const row = nodes.find((node) => {
      const bounds = node.getBoundingClientRect();
      return bounds.height > 0 && bounds.bottom > rect.top + 1 && bounds.top < rect.bottom;
    });
    const fresh = el.querySelector('button.fresh:not([hidden])');
    return { rows: nodes.map((node) => node.dataset.key),
      reading: row ? { id: row.dataset.key, y: row.getBoundingClientRect().top - rect.top,
        scroll: el.scrollTop } : null, fresh: fresh?.textContent ?? null };
  }, { feed, notes });
}

export async function waitFor(attempt, timeout = 4500) {
  const until = performance.now() + timeout;
  do {
    const result = await attempt();
    if (result) return result;
    await delay(40);
  } while (performance.now() < until);
  return null;
}

export async function checkStartup(page, base, expected) {
  await page.goto(base, { waitUntil: 'commit', timeout: 10000 });
  const first = await waitFor(() => page.evaluate(() => window.experienceFirstUsable ?? null));
  await waitFor(async () => {
    const { rows } = await evidence(page);
    return expected.every((id) => rows.includes(id));
  });
  const observed = await evidence(page);
  return { first, ...observed, correctness: compareRows(expected, observed.rows) };
}

export async function cachedIds(page, expected) {
  return page.evaluate(async (expected) => {
    if (!(await indexedDB.databases()).some(({ name }) => name === 'lkjstr-wasm')) return [];
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('lkjstr-wasm');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      if (!db.objectStoreNames.contains('events')) return [];
      const store = db.transaction('events').objectStore('events');
      const keys = await Promise.all(expected.map((id) => new Promise((resolve, reject) => {
        const request = store.getKey(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })));
      return keys.filter((key) => key !== undefined);
    } finally { db.close(); }
  }, expected);
}

export async function useReader(page, relay, profile, initial, fresh, cpu, cover) {
  const expected = [...ids(fresh), ...initial];
  const target = fresh[0].id;
  const active = await waitFor(() => relay.liveRoutes().length === relay.relays.length);
  const list = page.locator(feed);
  const box = await list.boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.wheel(0, 480);
  await waitFor(async () => {
    const reading = (await evidence(page)).reading;
    return reading?.scroll > 150 && reading.id !== initial[0];
  });
  await delay(350);
  const before = await evidence(page);
  const atIdleStart = await cpu.sample?.();
  await delay(600);
  const atIdleEnd = await cpu.sample?.();
  const oldSockets = relay.observer.snapshot().active;
  let lifecycle = cover ? await hideTab(page, cover, profile, relay) : null;
  const offered = relay.observer.trace.length;
  const offeredAt = performance.now();
  const publishedAt = Date.now();
  const outage = async (value) => {
    if (profile.outageRoute !== undefined) relay.interrupt(profile.outageRoute, value);
    else {
      relay.outage(value);
      await page.context().setOffline(value);
    }
  };
  if (profile.outageMs) await outage(true);
  try {
    relay.arrivals(fresh, profile.outageRoute);
    if (profile.outageMs) await delay(profile.outageMs);
  } finally {
    if (profile.outageMs) await outage(false);
  }
  if (lifecycle) await delay(profile.hiddenMs);
  const recoveredAt = performance.now();
  const recoveryRequestedAt = Date.now();
  if (lifecycle) lifecycle = { ...lifecycle, ...await showTab(page, cover, relay) };
  const freshButton = list.locator('button.fresh:not([hidden])');
  const signal = await waitFor(async () => {
    const sample = await evidence(page);
    if (sample.reading?.id === target) return 'visible';
    if (sample.fresh !== null && await freshButton.isVisible()) return 'new';
    return null;
  }, profile.outageMs || lifecycle ? 15000 : 4500);
  const signalAt = performance.now();
  const held = await evidence(page);
  const anchorDelta = before.reading && held.reading?.id === before.reading.id
    ? Math.round((held.reading.y - before.reading.y) * 10) / 10 : null;
  const anchorStable = before.reading?.scroll > 150 && anchorDelta !== null && Math.abs(anchorDelta) <= 2;
  let action = null;
  if (signal === 'new') {
    await freshButton.click();
    action = 'New';
  } else if (!signal) {
    await list.focus();
    await page.keyboard.press('Home');
    action = 'Home fallback';
  }
  const visible = await waitFor(async () => (await evidence(page)).reading?.id === target);
  const visibleAt = performance.now();
  const newestVisibleAt = Date.now();
  const atArrivalEnd = await cpu.sample?.();
  const atVisible = visible ? await evidence(page) : null;
  if (visible) await waitFor(async () => {
    const { rows } = await evidence(page);
    return expected.every((id) => rows.includes(id));
  });
  const final = await evidence(page);
  const arrivalTrace = relay.observer.trace.slice(offered);
  const newSockets = arrivalTrace.filter(({ t }) => t === 'socket.open').map(({ id }) => id);
  const frames = arrivalTrace.filter(({ t, direction, event }) =>
    t === 'EVENT' && direction === 'out' && fresh.some(({ id }) => id === event));
  const replayedIds = profile.outageMs ? [...new Set(frames.filter(({ id }) => newSockets.includes(id))
    .map(({ event }) => event))] : [];
  if (lifecycle) lifecycle = wakeEvidence(await transportTrace(page), lifecycle,
    relay.observer.trace, ids(fresh), visible ? newestVisibleAt : null);
  let peer;
  if (profile.peer) {
    await selectTab(cover, page, 2);
    const peerFresh = cover.locator(`${feed} button.fresh:not([hidden])`);
    await waitFor(async () => {
      const sample = await evidence(cover);
      if (sample.reading?.id === target) return true;
      if (sample.fresh && await peerFresh.isVisible()) await peerFresh.click();
      return false;
    });
    const observed = await evidence(cover);
    peer = { ...observed, correctness: compareRows(expected, observed.rows),
      atHead: observed.reading?.id === target, sameOrigin: new URL(cover.url()).origin === new URL(page.url()).origin,
      activeSockets: relay.observer.snapshot().active, worker: await transportTrace(cover) };
  }
  return {
    before, held, atVisible, final, anchorDelta, anchorStable, signal, action, activeBefore: Boolean(active),
    publishedAt, recoveryRequestedAt, newestVisibleAt: visible ? newestVisibleAt : null,
    arrivalMs: visible ? Math.round(visibleAt - offeredAt) : null,
    recoveryMs: visible && (profile.outageMs || lifecycle) ? Math.round(visibleAt - recoveredAt) : null,
    signalMs: signal ? Math.round(signalAt - offeredAt) : null,
    firstWireArrivalAt: frames[0]?.at ?? null,
    replayOnNewSocket: profile.outageMs ? fresh.every(({ id }) => replayedIds.includes(id)) : null,
    replayedIds, arrivalFrames: frames,
    oldSockets, newSockets, lifecycle, peer, correctness: compareRows(expected, final.rows),
    cpu: cpu.unavailable ? { unavailable: cpu.unavailable } : {
      idle: cpuDelta(atIdleStart, atIdleEnd), arrival: cpuDelta(atIdleEnd, atArrivalEnd),
    },
  };
}

export async function runScenario({ name, dist, fixture, profile }, result) {
  const directory = await mkdtemp(join(tmpdir(), 'lava89-bench-profile-'));
  let relay, server, browser, page;
  const initial = ids(fixture.initial);
  const onPageError = (error) => {
    if (result.pageErrors.length < 20) result.pageErrors.push(error.message);
  };
  try {
    relay = await startRelay(fixture, profile);
    result.coverage = relay.coverage;
    server = await serveBuild(dist, relay.url);
    const open = async () => {
      browser = await openBrowser(name, directory, server.base, relay.relays, initial, Boolean(profile.hiddenMs));
      const { context } = browser;
      page = context.pages()[0] ?? await context.newPage();
      if (profile.hiddenMs && name === 'chromium') await page.setViewportSize(viewport);
      result.browserVersion = context.browser()?.version() ?? await page.evaluate(() => navigator.userAgent);
      page.on('pageerror', onPageError);
    };
    await open();
    result.cold = await checkStartup(page, server.base, initial);
    let retained = [];
    await waitFor(async () => {
      retained = await cachedIds(page, initial);
      return retained.length === initial.length;
    });
    result.cold.committedIds = retained;
    await waitFor(() => relay.eoseRoutes().length === relay.relays.length);
    result.cold.eoseRoutes = relay.eoseRoutes();
    result.cold.worker = await transportTrace(page);
    await browser.close();
    browser = undefined;

    relay.mute(true);
    const warmFrom = relay.observer.trace.length;
    await open();
    result.warm = await checkStartup(page, server.base, initial);
    result.warm.wireEvents = relay.observer.trace.slice(warmFrom).filter(({ t, direction }) =>
      t === 'EVENT' && direction === 'out').length;
    relay.mute(false);
    const cover = profile.hiddenMs ? await openCover(page, name, server.base, onPageError) : null;
    result.reader = await useReader(page, relay, profile, initial, fixture.fresh,
      await cpuSampler(browser.context, page, name), cover);
    result.warm.worker = await transportTrace(page);
  } catch (error) {
    result.error = error.stack ?? String(error);
    if (page) result.failedDom = await evidence(page).catch(() => null);
  } finally {
    if (relay) result.wire = relay.observer.trace;
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally {
        try { await relay?.close(); } finally { await rm(directory, { recursive: true, force: true }); }
      }
    }
  }
}
