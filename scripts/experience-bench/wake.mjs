import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { viewport } from './browser.mjs';

export const transportTrace = (page) => page.evaluate(() => window.transportTrace ?? []).catch(() => []);

const xdo = (...args) => execFileSync('xdotool', args, { encoding: 'utf8', timeout: 3000 }).trim();

async function activateOwnedWindow(pages) {
  const title = `lava89-bench-${randomUUID()}`;
  await Promise.all(pages.map((page) =>
    page.evaluate((value) => { document.title = value; }, title)));
  await delay(100);
  const windows = xdo('search', '--onlyvisible', '--name', title).split('\n');
  if (windows.length !== 1) throw Error(`Expected one native browser window, found ${windows.length}`);
  const [window] = windows;
  xdo('windowactivate', '--sync', window);
  if (xdo('getactivewindow') !== window) throw Error('Benchmark browser window did not activate');
}

export async function openCover(page, name, base, onPageError) {
  const context = page.context();
  let cover;
  if (name === 'firefox') {
    // Open in the existing native window so the two documents are actual tabs.
    await activateOwnedWindow([page]);
    [cover] = await Promise.all([context.waitForEvent('page', { timeout: 5000 }),
      Promise.resolve().then(() => xdo('key', '--clearmodifiers', 'ctrl+t'))]);
  } else {
    cover = await context.newPage();
  }
  cover.on('pageerror', onPageError);
  try {
    if (name === 'chromium') await cover.setViewportSize(viewport);
    await cover.goto(base, { waitUntil: 'domcontentloaded' });
    await selectTab(page, cover, 1);
    return cover;
  } catch (error) {
    await cover.close().catch(() => {});
    throw error;
  }
}

async function hasVisibility(selected, other, timeout) {
  const until = performance.now() + timeout;
  do {
    const [front, back] = await Promise.all([selected, other].map((page) =>
      page.evaluate(() => document.visibilityState)));
    if (front === 'visible' && back === 'hidden') return true;
    await delay(40);
  } while (performance.now() < until);
  return false;
}

export async function selectTab(selected, other, index) {
  await selected.bringToFront();
  if (await hasVisibility(selected, other, 400)) return;
  // Some automation backends activate the target without selecting the tab
  // in the browser window. Find only the window that owns these test pages.
  await activateOwnedWindow([selected, other]);
  const modifier = selected.context().browser()?.browserType().name() === 'firefox' ? 'alt' : 'ctrl';
  xdo('key', '--clearmodifiers', `${modifier}+${index}`);
  if (!await hasVisibility(selected, other, 5000)) {
    const states = await Promise.all([selected, other].map((page) => page.evaluate(() => document.visibilityState)));
    throw Error(`Native tab selection left the selected and other documents ${states.join(' / ')}`);
  }
}

export async function hideTab(page, cover, profile, relay) {
  const traceStart = relay.observer.trace.length;
  await selectTab(cover, page, 2);
  const hiddenAt = Date.now();
  if (profile.stale) {
    // The foreground peer keeps the shared socket wanted. Let its own wake
    // finish on the healthy link before inducing the fault for the reader.
    const until = performance.now() + 6500;
    while (performance.now() < until) {
      if (relay.observer.trace.slice(traceStart).some(({ t, direction, wire }) =>
        t === 'EOSE' && direction === 'out' && wire?.startsWith('wake'))) break;
      await delay(40);
    }
  }
  const before = relay.observer.snapshot();
  if (profile.stale) relay.observer.retireSockets();
  return { hiddenAt, socketsAtHide: before.active, socketsBeforeOffer: relay.observer.snapshot().active };
}

export async function showTab(page, cover, relay) {
  const socketsBeforeReturn = relay.observer.snapshot().active;
  const returnRequestedAt = Date.now();
  await selectTab(page, cover, 1);
  return { returnRequestedAt, socketsBeforeReturn };
}

export function wakeEvidence(trace, state, wire, fresh, newestVisibleAt) {
  const focus = trace.filter(({ t, at, trusted }) =>
    t === 'visibilitychange' && trusted && at >= state.hiddenAt - 1000);
  const hidden = focus.filter(({ state: visibility, at }) => visibility === 'hidden' && at <= state.hiddenAt).at(-1);
  const visible = focus.find(({ state: visibility, at }) => visibility === 'visible' && at >= state.returnRequestedAt);
  const dropped = wire.filter(({ direction, event }) => direction === 'drop' && fresh.includes(event));
  const wakeRequests = wire.filter(({ t, direction, wire: id, at }) =>
    t === 'REQ' && direction === 'in' && id?.startsWith('wake') && at >= state.returnRequestedAt);
  const replacement = new Set(wire.filter(({ t, at }) => t === 'socket.open' &&
    at >= state.returnRequestedAt).map(({ id }) => id));
  const replay = wire.filter(({ direction, id, event }) =>
    direction === 'out' && replacement.has(id) && fresh.includes(event));
  const replayed = new Set(replay.map(({ event }) => event));
  const unanswered = wakeRequests.filter((req) => wire.some(({ t, direction, id, wire }) =>
    t === 'EOSE' && direction === 'drop' && id === req.id && wire === req.wire));
  const retiredOnReturn = wire.filter(({ t, id, at }) => t === 'socket.close' &&
    at >= state.returnRequestedAt && at <= (replay[0]?.at ?? Infinity) && state.socketsBeforeReturn.includes(id));
  return { ...state, hidden, visible, wakeRequests, unanswered, retiredOnReturn, dropped,
    hiddenMs: hidden && visible ? visible.at - hidden.at : null,
    fromNativeWakeMs: Number.isFinite(newestVisibleAt) && visible ? newestVisibleAt - visible.at : null,
    replayedIds: fresh.filter((id) => replayed.has(id)) };
}
