// node scripts/scroll-bench/summarize.mjs OUTPUT [MATCHING_APP_SOURCE_MAP]
import { readFile, readdir } from 'node:fs/promises';
import { SourceMap } from 'node:module';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { sampledWork } from './profile.mjs';

const [dir, mapPath] = process.argv.slice(2);
const map = mapPath && new SourceMap(JSON.parse(await readFile(mapPath)));
const files = await readdir(dir);
const quantile = (a, p) => a.length ? a.toSorted((x,y) => x-y)[Math.ceil(p*a.length)-1] : null;

function location(stack) {
  const first = stack?.find(f => /\/app-[a-f0-9]+\.js$/.test(f.url ?? f.scriptName) &&
    Number.isInteger(f.lineNumber) && Number.isInteger(f.columnNumber) && f.lineNumber > 0 && f.columnNumber > 0);
  if (!first) return 'unattributed';
  // Trace timeline stacks are one-based, unlike ProfileChunk callFrame positions.
  const pos = map?.findEntry(first.lineNumber - 1, first.columnNumber - 1);
  return pos?.originalSource ? pos.originalSource + ':' + (pos.originalLine + 1) :
    (first.url ?? first.scriptName).split('/').at(-1) + ':' + first.lineNumber + ':' + first.columnNumber;
}

function aggregate(trace, phase) {
  const start = trace.find(e => e.name === 'scroll-start:' + phase);
  const end = trace.find(e => e.name === 'scroll-end:' + phase);
  if (!start || !end) throw Error('Missing marks for ' + phase);
  const inWindow = trace.filter(e => e.ts >= start.ts && e.ts < end.ts);
  const renderer = inWindow.filter(e => e.pid === start.pid);
  const main = renderer.filter(e => e.tid === start.tid && e.ph === 'X');
  const tasks = main.filter(e => ['RunTask', 'ThreadControllerImpl::RunTask'].includes(e.name));
  const callbacks = main.filter(e => ['EventDispatch', 'FunctionCall', 'FireAnimationFrame', 'TimerFire', 'RunMicrotasks'].includes(e.name));
  // Paint events can nest. Sum interval unions on this one thread, clipped to the measured window.
  const work = {};
  for (const category of ['RunTask', 'Layout', 'UpdateLayoutTree', 'PrePaint', 'Paint', 'MajorGC', 'MinorGC']) {
    const entries = category === 'RunTask' ? tasks : main.filter(e => e.name === category);
    let last = start.ts;
    work[category] = 0;
    for (const e of entries.toSorted((a, b) => a.ts - b.ts)) {
      const finish = Math.min(end.ts, e.ts + e.dur);
      work[category] += Math.max(0, finish - Math.max(last, e.ts)) / 1000;
      last = Math.max(last, finish);
    }
  }
  const forced = {}, handlers = {}, frameGaps = [];
  for (const e of main) {
    if (e.name === 'EventDispatch') {
      const type = e.args.data?.type ?? 'unknown';
      handlers[type] = (handlers[type] ?? 0) + e.dur / 1000;
    }
    if (['Layout', 'UpdateLayoutTree'].includes(e.name)) {
      const enclosing = callbacks.filter(c => c.ts <= e.ts && c.ts + c.dur >= e.ts + e.dur);
      if (!enclosing.length) continue;
      const stack = e.args.beginData?.stackTrace ?? e.args.data?.stackTrace ??
        enclosing.reverse().map(c => c.args.data).filter(Boolean);
      const key = e.name + ' ' + location(stack);
      forced[key] = (forced[key] ?? 0) + e.dur / 1000;
    }
  }
  const frames = [...new Set(renderer.filter(e => e.name === 'DrawFrame').map(e => e.ts))].sort((a,b) => a-b);
  for (let i = 1; i < frames.length; i++) frameGaps.push((frames[i] - frames[i-1]) / 1000);
  const decodeMs = {};
  // Different decode names can nest. The raster/GPU process may own a decode.
  const processNames = new Map(trace.filter(e => e.name === 'process_name').map(e => [e.pid, e.args.name]));
  for (const e of inWindow) {
    if (e.ph !== 'X' || !/(image.*decode|decode.*image)/i.test(e.name)) continue;
    const owner = e.pid === start.pid ? (e.tid === start.tid ? 'main' : 'renderer background') :
      processNames.get(e.pid) ?? 'other process';
    const key = owner + ' ' + e.name;
    decodeMs[key] = (decodeMs[key] ?? 0) + e.dur / 1000;
  }
  const drops = renderer.filter(e => e.name === 'DroppedFrame');
  const shifts = renderer.filter(e => e.tid === start.tid && e.name.startsWith('feed-shift:'))
    .sort((a, b) => a.ts - b.ts);
  const styleUpdates = main.filter(e => e.name === 'UpdateLayoutTree').sort((a, b) => a.ts - b.ts);
  const shiftFlushes = shifts.map((mark, i) => {
    const task = tasks.find(t => t.ts <= mark.ts && mark.ts < t.ts + t.dur);
    if (!task) return null;
    const until = Math.min(task.ts + task.dur, shifts[i + 1]?.ts ?? end.ts);
    const update = styleUpdates.find(e => mark.ts <= e.ts && e.ts < until);
    return update ? { delayMs: (update.ts - mark.ts) / 1000, styleMs: update.dur / 1000,
      elements: update.args.elementCount, site: location(update.args.beginData?.stackTrace) } : null;
  });
  return { workMs: work, forcedMs: forced, dispatchMs: handlers, decodeMs, shiftFlushes,
    mainLongTaskMs: tasks.filter(e => e.dur >= 50000).map(e => e.dur / 1000),
    drawnFrames: frames.length, drawGapP95: quantile(frameGaps, .95),
    droppedMarkers: drops.length, partiallyUpdatedDropMarkers: drops.filter(e => e.args?.hasPartialUpdate).length,
    sampled: sampledWork(trace, start, end, map) };
}

for (const file of files.filter(f => f.endsWith('.json') && !f.includes('profile') && !f.endsWith('-store.json') && f !== 'fixture.json')) {
  const r = JSON.parse(await readFile(join(dir, file)));
  if (!r.times?.length) continue;
  const gaps = r.times.slice(1).map((t,i) => t - r.times[i]);
  const secs = ((r.end ?? r.times.at(-1)) - (r.start ?? r.times[0])) / 1000;
  const trace = r.phase + '.trace.json.gz';
  const details = files.includes(trace) ? aggregate(JSON.parse(gunzipSync(await readFile(join(dir, trace)))).traceEvents, r.phase) : {};
  console.log(JSON.stringify({ phase: r.phase, frameSamples: r.times.length, rafGapP95: quantile(gaps, .95),
    rafGapMax: Math.max(...gaps), gapsOver50ms: gaps.filter(g => g > 50).length, observedSec: secs, scrolls: r.scrolls,
    workerMessages: r.messages, workerHz: Object.values(r.messages).reduce((a,b) => a+b, 0) / secs,
    rows: [r.before.rows, r.after.rows], mounted: r.mounted, removed: r.removed, ...details }));
}
