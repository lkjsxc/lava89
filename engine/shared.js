// Loading WASM can outlast the runtime watchdog on a thin connection.
import init, { start_shared } from './lava89_engine.js';
const queued = []; // At most 32 ports, matching the host's client bound.
let waiting = 0;
// A trapped WASM instance cannot run again. Tell each page, which then starts a
// fresh engine; a closed Worker no longer matches a new connection.
const ports = new Set(); // The 64 most recent client ports.
const remember = (event) => {
  for (const port of event.ports) {
    ports.delete(port);
    ports.add(port);
    if (ports.size > 64) ports.delete(ports.values().next().value);
  }
};
let stopped = false;
// Stop the superseded host when it next makes progress. Its outstanding
// per-note Web Locks stay with it until release, even during a long stall.
const fence = self.name && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(self.name) : null;
if (fence) fence.onmessage = ({data}) => {
  if (!data?.retire) return;
  stopped = true;
  self.engineHandle?.free();
  fence.close();
  self.close();
};
const stop = (reason) => {
  if (stopped) return;
  stopped = true;
  for (const port of ports) port.postMessage({ t: 'engine.stopped', reason: String(reason).slice(0, 2000) });
  self.close();
};
self.lava89EngineStopped = stop;
const trapped = (error) => { if (error instanceof WebAssembly.RuntimeError) stop(error); };
self.addEventListener?.('error', (event) => trapped(event.error));
self.addEventListener?.('unhandledrejection', (event) => trapped(event.reason));
const alive = () => {
  for (const event of queued) for (const port of event.ports) port.postMessage({ t: 'heartbeat' });
};
self.onconnect = (event) => {
  if (!event.ports.length || waiting + event.ports.length > 32) {
    for (const port of event.ports) { port.postMessage({t:'reconnect'}); port.close(); }
    return;
  }
  waiting += event.ports.length;
  remember(event);
  queued.push(event);
  for (const port of event.ports) port.postMessage({ t: 'heartbeat' });
};
const timer = setInterval(alive, 10000);
let expired = false, timeout;
const deadline = new Promise((_, reject) => {
  timeout = setTimeout(() => {
    expired = true;
    reject(new Error('engine startup timed out'));
  }, 15 * 60000);
});
try {
  await Promise.race([init(), deadline]);
  const start = () => {
    if (stopped) return;
    self.engineHandle?.free();
    self.engineHandle = start_shared(start);
    const attach = self.onconnect;
    self.onconnect = (event) => { remember(event); attach(event); };
  };
  start();
  for (const event of queued.splice(0)) self.onconnect(event);
} catch (error) {
  for (const event of queued.splice(0)) for (const port of event.ports) port.close();
  if (expired) self.close();
  throw error;
} finally {
  clearInterval(timer);
  clearTimeout(timeout);
}
