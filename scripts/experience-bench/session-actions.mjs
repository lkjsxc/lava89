import { compareRows, profiles } from './fixture.mjs';
import { evidence, useReader, waitFor } from './scenario.mjs';
import { openCover } from './wake.mjs';

const global = '.view[data-kind="global"]:visible';
const view = (kind) => `.view[data-kind="${kind}"]:visible`;
const tab = (kind) => `.tab[data-view="${kind}"] .tab-pick`;
const currentRows = (page) => page.locator(`${global} .list > .note[data-key]`);

async function atHead(page, target) {
  return waitFor(async () => {
    const state = await evidence(page);
    if (state.reading && state.reading.id === (target ?? state.rows[0])) return state;
    return null;
  });
}

async function goToHead(page, target) {
  const list = page.locator(global);
  await list.waitFor();
  const fresh = list.locator('button.fresh:not([hidden])');
  await list.focus();
  await page.keyboard.press('Home');
  return waitFor(async () => {
    const state = await evidence(page);
    if (state.reading && state.reading.id === (target ?? state.rows[0])) return state;
    if (state.fresh && await fresh.isVisible()) await fresh.click();
    return null;
  });
}

async function inputPaint(page, input) {
  await page.evaluate(() => {
    window.sessionPaint = null;
    document.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      requestAnimationFrame(() => requestAnimationFrame((at) => {
        window.sessionPaint = at - event.timeStamp;
      }));
    }, { capture: true, once: true });
  });
  await input();
  return waitFor(() => page.evaluate(() => window.sessionPaint), 1000);
}

async function openNoteView(page, kind, known) {
  const knownIds = new Set(known.map(({ id }) => id));
  const id = await waitFor(async () => (await evidence(page)).rows.find((id) => knownIds.has(id)));
  if (!id) throw Error('Global did not show a known fixture note to open');
  const note = currentRows(page).and(page.locator(`[data-key="${id}"]`));
  const selector = kind === 'thread' ? '.nmain .text' : '.nhead > button.name';
  const target = page.locator(view(kind));
  const expectedRow = kind === 'thread' ? `.th-focus[data-key="${id}"]` :
    `.note[data-key="${id}"]`;
  try {
    const inputPaintMs = await inputPaint(page, () => note.locator(selector).first().click());
    await target.locator(expectedRow).first().waitFor();
    return { ok: true, id, inputPaintMs };
  } finally {
    const opened = page.locator(`.tab.active[data-view="${kind}"], .tab.active[data-view^="${kind}~"]`);
    if (await opened.count() === 1) {
      await opened.locator('.x').click();
      await page.locator(global).waitFor();
    }
  }
}

async function switchView(page) {
  const inputPaintMs = await inputPaint(page, () => page.locator(tab('docs')).click());
  await page.locator(view('docs')).waitFor();
  await page.locator(tab('global')).click();
  await page.locator(global).waitFor();
  return { ok: true, inputPaintMs };
}

async function publish(page, relay, account, content) {
  const from = Date.now();
  const composer = page.locator(view('compose'));
  await composer.locator('textarea').fill(content);
  await composer.getByRole('button', { name: 'Post', exact: true }).click();
  const acknowledgements = () => relay.observer.trace.filter(({ t, direction, wire, at, accepted }) =>
    t === 'OK' && direction === 'out' && accepted && at >= from && account.signed.has(wire));
  const complete = await waitFor(() => new Set(acknowledgements().map(({ route }) => route)).size ===
    relay.relays.length && account.signed.size === 1, 15000);
  return { ok: Boolean(complete), exactSignedIds: [...account.signed.keys()], acknowledgements: acknowledgements() };
}

async function peerDelivery(page, base, relay, events, onPageError) {
  const peer = await page.context().newPage();
  peer.on('pageerror', onPageError);
  try {
    await peer.goto(base, { waitUntil: 'domcontentloaded' });
    if (!await atHead(peer)) throw Error('Peer tab did not show the Global head before arrivals');
    const expected = events.map(({ id }) => id);
    relay.arrivals(events);
    const [primary, secondary] = await Promise.all([page, peer].map((tab) => goToHead(tab, expected[0])));
    const [primaryRows, peerRows] = await Promise.all([page, peer].map(evidence));
    const sockets = relay.observer.snapshot().active;
    const correctness = compareRows(expected, primaryRows.rows.filter((id) => expected.includes(id)));
    const peerCorrectness = compareRows(expected, peerRows.rows.filter((id) => expected.includes(id)));
    const exact = [correctness, peerCorrectness].every((checks) => Object.values(checks).every((ids) => !ids.length));
    const ok = Boolean(primary && secondary && exact && sockets.length === relay.relays.length);
    return { ok, correctness, peerCorrectness, expected, secondary: peerRows,
      activeSockets: sockets, nativeVisibility: false };
  } finally {
    await peer.close();
  }
}

async function readerArrival(step, { page, name, base, relay, known, nativeVisibility, onPageError }) {
  const { action, events } = step;
  const target = known[0]?.id;
  await goToHead(page, target);
  if (action === 'two-tabs' && !nativeVisibility)
    return peerDelivery(page, base, relay, events, onPageError);
  const profile = action === 'return-to-tab' ? profiles['stale-wake'] :
    action === 'two-tabs' ? profiles['two-tabs'] :
      action === 'interrupt-relay' ? { ...profiles.reconnect, outageRoute: 1 } : {};
  const cover = profile.hiddenMs ? await openCover(page, name, base, onPageError) : null;
  try {
    const recent = (await evidence(page)).rows.filter((id) => known.some((event) => event.id === id)).slice(0, 8);
    const expected = events.map(({ id }) => id);
    const reader = await useReader(page, relay, profile, recent, events, { unavailable: 'sampled by session' }, cover);
    const allRows = [...events, ...known].map(({ id }) => id);
    const correctness = compareRows(allRows, reader.final.rows);
    correctness.missing = expected.filter((id) => !reader.final.rows.includes(id));
    const peerCorrectness = reader.peer ? compareRows(allRows, reader.peer.rows) : null;
    if (peerCorrectness) peerCorrectness.missing = expected.filter((id) => !reader.peer.rows.includes(id));
    const { lifecycle } = reader;
    const faults = Object.values(correctness).some((ids) => ids.length);
    const wakeProven = !profile.stale || (lifecycle?.hidden && lifecycle.visible &&
      expected.every((id) => lifecycle.replayedIds.includes(id) &&
        lifecycle.dropped.some((frame) => frame.event === id && lifecycle.socketsBeforeReturn.includes(frame.id))));
    const peerOK = !profile.peer || (reader.peer?.atHead && reader.peer.sameOrigin &&
      Object.values(peerCorrectness).every((ids) => !ids.length) && reader.peer.activeSockets.length === relay.relays.length);
    return { ok: Boolean(reader.signal && reader.atVisible && reader.anchorStable && !faults && wakeProven && peerOK &&
      (!profile.outageMs || reader.replayOnNewSocket)), expected, correctness, peerCorrectness, reader };
  } finally {
    await cover?.close();
  }
}

export async function runAction(step, session) {
  const { page, relay, account, content, nativeVisibility, known } = session;
  switch (step.action) {
    case 'relay-arrivals':
      relay.arrivals(step.events);
      return { ok: true };
    case 'read-feed': {
      const state = await goToHead(page, known[0]?.id);
      return { ok: Boolean(state), state };
    }
    case 'open-profile': return openNoteView(page, 'profile', known);
    case 'open-thread': return openNoteView(page, 'thread', known);
    case 'switch-view': return switchView(page);
    case 'publish': return publish(page, relay, account, content);
    case 'return-to-tab':
      if (!nativeVisibility) {
        relay.arrivals(step.events);
        return { unavailable: 'Trusted native visibility could not be established in Firefox automation' };
      }
      return readerArrival(step, session);
    default: return readerArrival(step, session);
  }
}
