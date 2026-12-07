import { readdirSync, readFileSync } from 'node:fs';

// Schedstat counts time on CPU and dispatches to CPU (including preemptions).
// Only inspect threads that CDP reports for this disposable browser.
export async function threads(cdp) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  const result = new Map();
  for (const { id, type } of processInfo) {
    const dir = '/proc/' + id + '/task';
    let tids;
    try { tids = readdirSync(dir); } catch { continue; }
    for (const tid of tids) {
      try {
        const path = dir + '/' + tid;
        const name = readFileSync(path + '/comm', 'utf8').trim();
        const stat = readFileSync(path + '/stat', 'utf8');
        const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
        const [cpu, , runs] = readFileSync(path + '/schedstat', 'utf8').trim().split(/\s+/).map(Number);
        const main = { browser: 'CrBrowserMain', renderer: 'CrRendererMain', GPU: 'CrGpuMain' };
        const group = (Number(tid) === id && main[type]) || ['SharedWorker', 'DedicatedWorker', 'ServiceWorker', 'CrRendererMain',
          'CrBrowserMain', 'CrGpuMain', 'VizCompositor', 'Compositor', 'ThreadPool']
          .find(prefix => name.startsWith(prefix)) || 'other';
        result.set(id + '/' + tid + '/' + start, { group: type + '/' + group, cpu, runs });
      } catch { /* The browser can retire threads between these reads. */ }
    }
  }
  return { result, processCpu: new Map(processInfo.map(p => [p.id, p.cpuTime])) };
}

export function difference(before, after) {
  const out = {};
  for (const [key, { group, cpu, runs }] of after.result) {
    const old = before.result.get(key);
    if (!old) continue;
    const row = out[group] ??= { cpuSeconds: 0, dispatches: 0 };
    row.cpuSeconds += (cpu - old.cpu) / 1e9;
    row.dispatches += runs - old.runs;
  }
  let processCpu = 0;
  for (const [id, time] of after.processCpu) {
    const old = before.processCpu.get(id);
    if (old !== undefined) processCpu += time - old;
  }
  return { threads: out, processCpu };
}

export function observePage() {
  if (!window.SharedWorker) return;
  const Native = window.SharedWorker;
  const messages = {};
  let generation = 0, serial = 0;
  let cancelStats;
  window.idlePort = { generation, ready: false, rows: 0 };
  window.SharedWorker = new Proxy(Native, { construct(target, args) {
    const worker = Reflect.construct(target, args);
    const port = worker.port;
    cancelStats?.();
    const state = window.idlePort = { generation: ++generation, ready: false, rows: 0 };
    let receive, request;
    port.addEventListener('message', ({ data }) => {
      if (data.t === 'stats' && data.req === request) {
        receive?.({ phases: data.stats.workerWork.phases, eventsStored: data.stats.totals.eventsStored,
          counters: data.stats.idleCounters, traffic: data.stats.traffic?.total, messages: { ...messages } });
      } else {
        if (data.t === 'ready') state.ready = true;
        if (data.t === 'rows') state.rows++;
        messages[data.t] = (messages[data.t] ?? 0) + 1;
      }
    });
    window.idleStats = () => new Promise((resolve, reject) => {
      request = 'idle-bench-' + ++serial;
      const finish = (callback, value) => {
        clearTimeout(timeout);
        cancelStats = receive = request = undefined;
        callback(value);
      };
      const timeout = setTimeout(() => finish(reject, Error('Stats timeout ' + JSON.stringify({
        requested: state, current: window.idlePort, messages,
      }))), 30000);
      // The page may replace its port before delivering a reply. Let the
      // sampler wait for the replacement to be ready before retrying.
      cancelStats = () => finish(resolve, null);
      receive = work => finish(resolve, { ...work, generation: state.generation });
      port.postMessage({ t: 'stats', req: request });
    });
    return worker;
  } });
}

export function installAccount({ base, account, profileTarget, relays }) {
  if (location.origin !== base) return;
  window.nostr = { getPublicKey: async () => account, signEvent: async () => { throw Error('Read-only account'); } };
  if (localStorage.getItem('lkjstr:migration')) return;
  const put = (k, v) => localStorage.setItem('lkjstr:' + k, JSON.stringify(v));
  const pane = k => ({ type: 'pane', id: 'tile-' + k, tabs: [k], active: k });
  put('migration', 'owner-audit-1');
  put('relays:', relays);
  put('relays:' + account, relays);
  put('settings', { language: 'en', visitorFilter: false, relaySync: false });
  put('view:main1:profile', { pubkey: profileTarget, show: 'posts' });
  put('layout:guest', pane('global'));
  put('layout:main', { type: 'split', id: 'root', dir: 'row', sizes: [.34, .22, .22, .22],
    children: ['global', 'home', 'notifications', 'profile'].map(pane) });
}
