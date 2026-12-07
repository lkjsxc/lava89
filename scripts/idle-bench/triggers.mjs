// Separate short trace outside the OS CPU measurement. Keep only counters.
// A recorded top-level task can contain several nested callbacks.
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export async function triggers(cdp, seconds = 8) {
  const threads = new Map(), processes = new Map(), totals = new Map();
  const observed = new Set(['RunTask', 'TimerFire', 'FireAnimationFrame', 'WebSocketReceive',
    'HandlePostMessage', 'EventDispatch', 'RunMicrotasks', 'Layout', 'UpdateLayoutTree',
    'Paint', 'Decode Image', 'MajorGC', 'MinorGC', 'GPUTask', 'RasterTask']);
  function receive({ value }) {
    for (const e of value) {
      const key = e.pid + '/' + e.tid;
      if (e.name === 'thread_name') threads.set(key, e.args.name);
      if (e.name === 'process_name') processes.set(e.pid, e.args.name);
      if (!observed.has(e.name)) continue;
      if (!totals.has(key)) totals.set(key, { pid: e.pid, events: {} });
      const row = totals.get(key).events[e.name] ??= {
        count: 0, cpuMs: 0, withCpu: 0, maxCpuMs: 0, wallMs: 0, maxWallMs: 0,
      };
      row.count++;
      if (Number.isFinite(e.tdur)) {
        const ms = e.tdur / 1000;
        row.cpuMs += ms;
        row.maxCpuMs = Math.max(ms, row.maxCpuMs);
        row.withCpu++;
      }
      if (Number.isFinite(e.dur)) {
        row.wallMs += e.dur / 1000;
        row.maxWallMs = Math.max(e.dur / 1000, row.maxWallMs);
      }
    }
  }
  cdp.on('Tracing.dataCollected', receive);
  try {
    await cdp.send('Tracing.start', { categories: 'toplevel,devtools.timeline' });
    const start = performance.now();
    await delay(seconds * 1000);
    const elapsedMs = performance.now() - start;
    const complete = once(cdp, 'Tracing.tracingComplete');
    await cdp.send('Tracing.end');
    await complete;
    return { elapsedMs, threads: [...totals].map(([key, { pid, events }]) => ({
      key, thread: threads.get(key), process: processes.get(pid), events,
    })) };
  } finally { cdp.off('Tracing.dataCollected', receive); }
}
