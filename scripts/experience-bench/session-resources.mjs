import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function linuxProcess(pid, path = '/proc') {
  try {
    const stat = readFileSync(`${path}/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    const fields = stat.slice(end + 2).split(' ');
    const children = readFileSync(`${path}/${pid}/task/${pid}/children`, 'utf8').trim();
    return {
      pid, command: stat.slice(stat.indexOf('(') + 1, end), children: children ? children.split(/\s+/).map(Number) : [],
      cpuTicks: fields.slice(11, 15).reduce((sum, field) => sum + Number(field), 0),
      rssPages: Number(fields[21]),
    };
  } catch { return null; }
}

function tree(root) {
  const process = linuxProcess(root);
  return process ? [process, ...process.children.flatMap(tree)] : [];
}

export async function sessionResources(browser, page, name, relay) {
  const isLinux = process.platform === 'linux';
  const hz = isLinux ? Number(execFileSync('getconf', ['CLK_TCK'])) : null;
  const pageSize = isLinux ? Number(execFileSync('getconf', ['PAGESIZE'])) : null;
  const rootName = name === 'chromium' ? /^(chrome|chromium)/ : /^firefox/;
  // Read only descendants of this runner so the other host browsers and the
  // fixture relay's own CPU and RSS stay outside the measurement.
  const roots = isLinux ? linuxProcess(process.pid)?.children.map((pid) => linuxProcess(pid))
    .filter((child) => child && rootName.test(child.command)) : [];
  const root = roots?.length === 1 ? roots[0].pid : null;
  const cdp = name === 'chromium' ? await browser.context.newCDPSession(page) : null;
  await cdp?.send('Performance.enable');
  return async () => {
    const counts = (await cdp?.send('Performance.getMetrics'))?.metrics;
    const taskSeconds = counts?.find((metric) => metric.name === 'TaskDuration')?.value;
    const processes = root ? tree(root) : [];
    return {
      atMs: performance.now(),
      pageTaskMs: taskSeconds === undefined ? null : taskSeconds * 1000,
      cpuMs: processes.length ? processes.reduce((sum, p) => sum + p.cpuTicks, 0) * 1000 / hz : null,
      rssMiB: processes.length ? processes.reduce((sum, p) => sum + p.rssPages, 0) * pageSize / 2 ** 20 : null,
      ...relay.observer.payloadBytes(),
    };
  };
}

function rate(before, after, key) {
  if (!Number.isFinite(before[key]) || !Number.isFinite(after[key]) || after[key] < before[key] ||
    after.atMs <= before.atMs) return null;
  return (after[key] - before[key]) * 1000 / (after.atMs - before.atMs);
}

export function resourceMetrics(samples) {
  const [first] = samples, last = samples.at(-1);
  const rss = samples.map(({ rssMiB }) => rssMiB).filter(Number.isFinite);
  return {
    elapsedMs: last.atMs - first.atMs,
    pageTaskMsPerSecond: rate(first, last, 'pageTaskMs'),
    cpuMsPerSecond: rate(first, last, 'cpuMs'),
    peakRssMiB: rss.length ? Math.max(...rss) : null,
    relayKiBPerSecond: (rate(first, last, 'inboundBytes') + rate(first, last, 'outboundBytes')) / 1024,
  };
}

export function sustainedTaskRate(samples, steps) {
  const byTime = new Map(samples.map((sample) => [sample.plannedMs, sample]));
  const pulses = new Set(steps.filter((step) => step.sustained).map((step) => step.atMs));
  const windows = [];
  for (const start of byTime.keys()) {
    if (start % 300000 !== 170000) continue;
    if (Array.from({ length: 10 }, (_, i) => start + i * 1000).every((atMs) => pulses.has(atMs))) {
      const first = byTime.get(start), last = byTime.get(start + 10000);
      if (first && last && rate(first, last, 'pageTaskMs') !== null)
        windows.push({ tasks: last.pageTaskMs - first.pageTaskMs, elapsed: last.atMs - first.atMs });
    }
  }
  return windows.length ? 1000 * windows.reduce((sum, window) => sum + window.tasks, 0) /
    windows.reduce((sum, window) => sum + window.elapsed, 0) : null;
}
