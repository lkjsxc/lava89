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
  const callbacks = main.filter(e => ['EventDispatch', 'FunctionCall', 'FireAnimationFrame', 'TimerFire', 'RunMicrotasks'].includes(e.name));
  const work = {}, forced = {}, handlers = {}, frameGaps = [];
  for (const e of main) {
    if (['Layout', 'UpdateLayoutTree', 'PrePaint', 'Paint', 'MajorGC', 'MinorGC', 'RunTask'].includes(e.name))
      work[e.name] = (work[e.name] ?? 0) + e.dur / 1000;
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
  const decodes = renderer.filter(e => /^(Decode Image|ImageDecodeTask|Image Decode)$/.test(e.name) && e.ph === 'X');
  // Decode events of different names can nest. Keep their totals separate.
  const decodeMs = {};
  for (const e of decodes) decodeMs[e.name] = (decodeMs[e.name] ?? 0) + e.dur / 1000;
  return { workMs: work, forcedMs: forced, dispatchMs: handlers, decodeMs,
    mainLongTaskMs: main.filter(e => e.name === 'RunTask' && e.dur >= 50000).map(e => e.dur / 1000),
    drawnFrames: frames.length, drawGapP95: quantile(frameGaps, .95),
    droppedMarkers: renderer.filter(e => e.name === 'DroppedFrame').length,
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
