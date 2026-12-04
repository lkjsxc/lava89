import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openBrowser, serveBuild, viewport } from './browser.mjs';
import { startRelay } from './relay.mjs';
import { cachedIds, checkStartup, waitFor } from './scenario.mjs';
import { runAction } from './session-actions.mjs';
import { fixtureAccount, mixedRelay } from './session-fixture.mjs';
import { sessionResources, resourceMetrics, sustainedTaskRate } from './session-resources.mjs';
import { median } from './session-score.mjs';

const ids = (events) => events.map(({ id }) => id);
const fraction = (values) => values.length ? 100 * values.filter(Boolean).length / values.length : null;
const medianOf = (values, read) => median(values.map(read));

function checkpointMetrics(result, rows, expected, stored, samples) {
  const readers = rows.filter((row) => row.reader).map(({ reader }) => reader);
  const checked = rows.filter((row) => row.expected);
  const observed = checked.flatMap((row) =>
    row.expected.map((id) => !row.correctness.missing.includes(id)));
  const publishes = rows.filter((row) => row.action === 'publish').map(({ ok }) => ok);
  const recoveries = rows.filter(({ action }) => action === 'interrupt-relay' || action === 'return-to-tab');
  return {
    coldFirstMs: result.cold.first?.ms ?? null,
    warmFirstMs: result.warm.first?.ms ?? null,
    inputPaintMs: medianOf(rows, ({ inputPaintMs }) => inputPaintMs),
    anchorShiftPx: medianOf(readers, ({ anchorDelta }) => anchorDelta === null ? null : Math.abs(anchorDelta)),
    freshnessMs: medianOf(rows.filter(({ action }) => action === 'read-history'), ({ reader }) => reader?.signalMs),
    completeness: fraction(observed),
    cacheCompleteness: fraction(expected.map((id) => stored.has(id))),
    duplicateRows: checked.length ? checked.reduce((sum, { correctness, peerCorrectness }) =>
      sum + correctness.duplicates.length + (peerCorrectness?.duplicates.length ?? 0), 0) : null,
    outageRecoveryMs: medianOf(recoveries.filter(({ action }) => action === 'interrupt-relay'),
      ({ reader }) => reader?.recoveryMs),
    wakeRecoveryMs: medianOf(recoveries, ({ reader }) => reader?.lifecycle?.fromNativeWakeMs),
    positionKept: fraction(recoveries.filter(({ unavailable }) => !unavailable)
      .map(({ reader }) => reader?.anchorStable)),
    actionsSucceeded: fraction(rows.filter(({ action, unavailable }) => action !== 'relay-arrivals' && !unavailable)
      .map(({ ok }) => ok)),
    published: fraction(publishes),
    ...resourceMetrics(samples),
  };
}

export async function runSession(options, result, save) {
  const { browser: name, dist, fixture, plan, firefoxExecutable } = options;
  const nativeVisibility = name === 'chromium' || Boolean(firefoxExecutable);
  const content = `Browsing session fixture post ${plan.seed}`;
  const account = fixtureAccount(content);
  const directory = await mkdtemp(join(tmpdir(), 'lava89-session-profile-'));
  const initial = ids(fixture.initial);
  const onPageError = (error) => {
    if (result.pageErrors.length < 20) result.pageErrors.push(error.message);
  };
  let relay, server, browser, page;
  const open = async () => {
    browser = await openBrowser(name, directory, server.base, relay.relays, initial,
      nativeVisibility, account, firefoxExecutable);
    page = browser.context.pages()[0] ?? await browser.context.newPage();
    await page.setViewportSize(viewport);
    page.on('pageerror', onPageError);
    result.browserVersion = browser.context.browser()?.version() ?? await page.evaluate(() => navigator.userAgent);
  };
  try {
    relay = await startRelay(fixture, mixedRelay, { write: true, acceptPublish: account.accept });
    result.wire = relay.observer.trace;
    server = await serveBuild(dist, relay.url);
    result.coverage = relay.coverage;
    await open();
    result.cold = await checkStartup(page, server.base, initial);
    let committed = [];
    await waitFor(async () => {
      committed = await cachedIds(page, initial);
      return committed.length === initial.length;
    });
    result.cold.committedIds = committed;
    await browser.close();
    browser = undefined;
    relay.mute(true);
    const warmStart = Date.now();
    await open();
    result.warm = await checkStartup(page, server.base, initial);
    result.warm.replayed = relay.observer.trace.filter(({ t, direction, at }) =>
      t === 'EVENT' && direction === 'out' && at >= warmStart).length;
    relay.mute(false);
    const startingFailures = result.correctnessFailures;
    for (const [label, startup] of [['cold', result.cold], ['warm', result.warm]]) {
      if (!startup.first || Object.values(startup.correctness).some((ids) => ids.length))
        startingFailures.push(`${label} startup did not show the exact seed rows`);
    }
    if (committed.length !== initial.length) startingFailures.push('Cold startup did not commit the exact seed IDs');
    if (result.warm.replayed) startingFailures.push('Warm startup received relay replay before measurement');
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.view[data-kind="compose"]:visible').waitFor({ timeout: 15000 });
    const active = await waitFor(() => relay.liveRoutes().length === relay.relays.length, 10000);
    if (!active) throw Error('Global did not subscribe to all fixture relay routes');
    const session = { page, name, base: server.base, relay, account, content, nativeVisibility,
      known: fixture.initial, onPageError };
    const sample = await sessionResources(browser, page, name, relay);
    process.stderr.write(`session started: ${name} ${result.browserVersion} ${plan.mode}\n`);
    await playSchedule(result, plan, fixture.steps, session, sample, save);
  } catch (error) {
    result.error = error.stack ?? String(error);
  } finally {
    if (relay) result.wire = relay.observer.trace;
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally {
        try { await relay?.close(); } finally { await rm(directory, { recursive: true, force: true }); }
      }
    }
  }
}

async function playSchedule(result, plan, steps, session, sample, save) {
  const series = result.resources;
  series.push({ ...await sample(), plannedMs: 0 });
  const origin = series[0].atMs;
  const samples = Array.from({ length: Math.floor((plan.durationMs - 1) / 10000) },
    (_, index) => ({ atMs: (index + 1) * 10000, action: 'sample' }));
  const checkpoints = plan.checkpointsMs.map((atMs) => ({ atMs, action: 'checkpoint' }));
  for (const step of [...samples, ...steps, ...checkpoints].sort((a, b) => a.atMs - b.atMs)) {
    await delay(Math.max(0, origin + step.atMs - performance.now()));
    if (step.action === 'sample') {
      series.push({ ...await sample(), plannedMs: step.atMs });
    } else if (step.action === 'checkpoint') {
      series.push({ ...await sample(), plannedMs: step.atMs });
      const expected = ids(session.known);
      const stored = new Set(await cachedIds(session.page, expected));
      const missing = expected.filter((id) => !stored.has(id));
      const metrics = checkpointMetrics(result, result.actions, expected, stored, series);
      metrics.sustainedPageTaskMsPerSecond = sustainedTaskRate(series, steps);
      const previous = result.checkpoints.at(-1)?.atMs ?? 0;
      const interval = series.filter(({ plannedMs }) => plannedMs >= previous);
      if (missing.length) result.correctnessFailures.push(`${step.atMs / 60000}m checkpoint missing ${missing.length} fixture IDs in storage`);
      result.checkpoints.push({ atMs: step.atMs, metrics, missing, stored: [...stored],
        intervalResources: { ...resourceMetrics(interval), sustainedPageTaskMsPerSecond: sustainedTaskRate(interval, steps) },
        correctnessFailures: [...result.correctnessFailures] });
      result.metrics = metrics;
      await save();
    } else {
      await executeStep(step, session, result, origin);
    }
  }
}

async function executeStep(step, session, result, origin) {
  const startedMs = performance.now() - origin;
  let observed;
  try { observed = await runAction(step, session); }
  catch (error) { observed = { ok: false, error: error.message }; }
  if (step.events) {
    if (observed.error) session.relay.arrivals(step.events);
    session.known = [...step.events, ...session.known];
  }
  if (observed.ok === false) {
    result.correctnessFailures.push(`${step.action} at ${step.atMs} ms failed${observed.error ? `: ${observed.error.split('\n')[0]}` : ''}`);
  }
  if (observed.ok === false || ['interrupt-relay', 'return-to-tab', 'two-tabs', 'publish'].includes(step.action))
    process.stderr.write(`${step.action} ${observed.unavailable ?? (observed.ok ? 'ok' : 'failed')}` +
      `${observed.error ? `: ${observed.error.split('\n')[0]}` : ''}\n`);
  result.actions.push({ action: step.action, plannedMs: step.atMs, startedMs,
    completedMs: performance.now() - origin, ...observed });
}
