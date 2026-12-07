// Read one complete run. CPU rates use the sum of measured seconds in the mode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
const setup = rows.find(r => r.setup);
assert(setup && rows.at(-1).complete, 'Incomplete benchmark recording');
console.log('# Idle CPU baseline');
console.log('\nChromium ' + setup.version + ', ' + setup.started + ', fixture ' + setup.digest + '.');
console.log('\n| Mode | Minutes | Offers | Relay events | MiB to browser | Worker CPU s/min | Worker dispatches/min | Renderer main CPU s/min | Browser total CPU s/min |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
const details = [];
for (const mode of new Set(rows.map(r => r.mode).filter(Boolean))) {
  const group = rows.filter(r => r.mode === mode);
  const total = key => group.reduce((s, r) => s + r[key], 0);
  const mins = total('elapsed') / 60000;
  const counts = new Map();
  for (const r of group) for (const [source, count] of Object.entries(r.threads)) {
    const item = counts.get(source) ?? { cpuSeconds: 0, dispatches: 0 };
    item.cpuSeconds += count.cpuSeconds;
    item.dispatches += count.dispatches;
    counts.set(source, item);
  }
  const rate = (source, field) => counts.has(source) ? counts.get(source)[field] / mins : 'unobserved';
  const worker = 'renderer/SharedWorker', page = 'renderer/CrRendererMain';
  const cells = [mode, mins, total('offered'), total('eventFrames'), total('relayBytes') / 2 ** 20,
    rate(worker, 'cpuSeconds'), rate(worker, 'dispatches'), rate(page, 'cpuSeconds'), total('processCpu') / mins];
  console.log('| ' + cells.map(v => typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : v).join(' | ') + ' |');
  const sample = rows.find(r => r.triggerMode === mode);
  assert(sample, 'Missing trigger trace');
  details.push('\n## ' + mode + '\n', '| Process/thread | CPU s/min | OS dispatches/min |',
    '|---|---:|---:|', ...[...counts.keys()].sort().map(k =>
      '| ' + k + ' | ' + rate(k, 'cpuSeconds').toFixed(3) + ' | ' + rate(k, 'dispatches').toFixed(1) + ' |'));
  if (group[0].phases) details.push('\n| Worker phase | Calls/min | Span ms/min |', '|---|---:|---:|');
  else details.push('\nThe app page stayed hidden. The harness issued no Stats requests during this interval.');
  for (const k of Object.keys(group[0].phases ?? {}).sort()) {
    const sum = field => group.reduce((s, r) => s + r.phases[k][field], 0) / mins;
    details.push('| ' + k + ' | ' + sum('calls').toFixed(1) + ' | ' + sum('elapsedMs').toFixed(1) + ' |');
  }
  details.push('\nObserved callback counts during a separate ' + (sample.elapsedMs / 1000).toFixed(2) + ' s trace.\n',
    '| Process/thread | Marker | Observed | Per minute at sampled rate | Longest wall ms |',
    '|---|---|---:|---:|---:|');
  const events = new Map();
  for (const { process, thread, events: markers } of sample.threads) {
    for (const [marker, obs] of Object.entries(markers)) {
      const k = (process ?? '?') + '/' + (thread ?? '?') + ' | ' + marker;
      const entry = events.get(k) ?? { count: 0, max: 0 };
      entry.count += obs.count;
      entry.max = Math.max(entry.max, obs.maxWallMs);
      events.set(k, entry);
    }
  }
  for (const [k, e] of [...events].sort(([a], [b]) => a.localeCompare(b)))
    details.push('| ' + k + ' | ' + e.count + ' | ' + (e.count * 60000 / sample.elapsedMs).toFixed(1) + ' | ' + e.max.toFixed(2) + ' |');
}
console.log('\nOS dispatch counts include preemptions. Chromium trace markers can nest. Worker phase spans use elapsed time and may overlap.');
console.log(details.join('\n'));
