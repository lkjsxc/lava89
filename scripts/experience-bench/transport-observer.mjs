// Optional transport instrumentation for astra's shared orchestration fixture.
// No application code or signed identity material is modified.
export async function observePorts(context) {
  await context.addInitScript(() => {
    const trace = window.transportTrace = [];
    const push = (entry) => {
      if (trace.length >= 4096) trace.shift();
      trace.push({ at: Date.now(), ...entry });
    };
    const describe = (m) => {
      if (!m || typeof m !== 'object') return;
      switch (m.t) {
        case 'hint': return { t: m.t, hidden: m.hint.pageHidden, subs: m.hint.visibleSubs, focused: m.hint.focusedSub };
        case 'open': return { t: m.t, sub: m.sub, source: m.query?.source, visible: m.visible };
        case 'window': return { t: m.t, sub: m.sub, anchor: m.anchor };
        case 'rows': return { t: m.t, sub: m.sub, ids: m.rows.map(r => r.key), atTop: m.atTop, atBottom: m.atBottom };
        case 'fresh': return { t: m.t, sub: m.sub, count: m.count };
        case 'status': return { t: m.t, connected: m.connected, wanted: m.wanted, offline: m.offline };
        case 'patch': return { t: m.t, sub: m.sub, operations: m.ops.map(op => ({ op: op.op, key: op.key, before: op.before, ids: op.rows?.map(r => r.key), id: op.row?.key })) };
        case 'publish.signed': case 'delivery': case 'result':
          return { t: m.t, req: m.req, ok: m.ok, relays: m.relays?.map(r => ({ url: r.url, state: r.state })) };
        case 'heartbeat': case 'ready': case 'reconnect': case 'detach': case 'close':
          return { t: m.t, wake: m.wake, sub: m.sub, version: m.version };
      }
    };
    if (typeof SharedWorker === 'function') {
      const Native = SharedWorker;
      let generation = 0;
      window.SharedWorker = new Proxy(Native, {
        construct(target, args) {
          const worker = Reflect.construct(target, args), id = ++generation, port = worker.port;
          push({ t: 'worker-port', id });
          const post = port.postMessage.bind(port);
          port.postMessage = (m, ...rest) => {
            const meta = describe(m);
            if (meta) push({ direction: 'out', id, ...meta });
            return post(m, ...rest);
          };
          port.addEventListener('message', ({ data }) => {
            const meta = describe(data);
            if (meta) push({ direction: 'in', id, ...meta });
          });
          window.retireFixturePort = () => {
            push({ t: 'fixture-port-retired', id });
            port.close();
          };
          return worker;
        },
      });
    } else push({ t: 'no-shared-worker' });
    for (const event of ['visibilitychange', 'freeze', 'resume'])
      document.addEventListener(event, (e) => push({ t: event, state: document.visibilityState, trusted: e.isTrusted }));
    for (const event of ['pageshow', 'pagehide', 'online', 'offline'])
      addEventListener(event, e => push({ t: event, state: document.visibilityState, persisted: e.persisted }));
  });
}

// Call before attaching the harness's connection handler. Retired sockets keep
// TCP open but never return a frame, and all delayed EOSEs retain their socket.
export function observeRelay(wss, { acceptPublish } = {}) {
  const trace = [], sockets = new Map(), silent = new Set(), timers = new Set();
  let next = 0, offline = false, eoseDelay = 0;
  let inboundBytes = 0, outboundBytes = 0;
  let eventFrames = 0, requests = 0;
  const mark = (entry) => {
    if (trace.length >= 12000) trace.shift();
    trace.push({ at: Date.now(), ...entry });
  };
  const meta = ([t, arg, ...rest]) => {
    if (t === 'EVENT') {
      const event = typeof arg === 'string' ? rest[0] : arg;
      return { t, wire: typeof arg === 'string' ? arg : undefined, event: event?.id, kind: event?.kind };
    }
    return { t, wire: arg, ...(t === 'REQ' ? { filters: rest } : {}), ...(t === 'OK' ? { accepted: rest[0] } : {}) };
  };
  const connect = (ws, request) => {
    const id = ++next, route = request.url;
    sockets.set(id, ws);
    mark({ t: 'socket.open', id, route });
    ws.on('close', () => { sockets.delete(id); silent.delete(id); mark({ t: 'socket.close', id, route }); });
    const send = ws.send.bind(ws);
    ws.send = (raw, ...args) => {
      let decoded;
      try { decoded = JSON.parse(String(raw)); } catch { return send(raw, ...args); }
      const frame = meta(decoded);
      const deliver = () => {
        if (ws.readyState !== 1 || offline || silent.has(id)) {
          mark({ direction: 'drop', id, route, ...frame });
          return;
        }
        outboundBytes += Buffer.byteLength(raw);
        if (frame.t === 'EVENT') eventFrames++;
        mark({ direction: 'out', id, route, ...frame });
        send(raw, ...args);
      };
      if (frame.t === 'EOSE' && eoseDelay) {
        const timer = setTimeout(() => { timers.delete(timer); deliver(); }, eoseDelay);
        timers.add(timer);
      } else deliver();
    };
    ws.on('message', raw => {
      inboundBytes += Buffer.byteLength(raw);
      const message = JSON.parse(String(raw));
      if (message[0] === 'REQ') requests++;
      mark({ direction: 'in', id, route, ...meta(message) });
      if (message[0] === 'EVENT' && acceptPublish && !offline && !silent.has(id)) {
        const accepted = acceptPublish(message[1]);
        ws.send(JSON.stringify(['OK', message[1].id, accepted, accepted ? '' : 'invalid fixture signature']));
      }
    });
  };
  wss.prependListener('connection', connect);
  return {
    trace, sockets,
    payloadBytes: () => ({ inboundBytes, outboundBytes }),
    frameCounts: () => ({ eventFrames, requests }),
    snapshot: () => ({ active: [...sockets.keys()], silent: [...silent], offline, eoseDelay }),
    retireSockets() { for (const id of sockets.keys()) silent.add(id); mark({ t: 'fixture-blackhole', ids: [...silent] }); },
    hardClose() { for (const ws of sockets.values()) ws.terminate(); mark({ t: 'fixture-close' }); },
    outage(value) {
      offline = value;
      if (value) for (const ws of sockets.values()) ws.terminate();
      mark({ t: 'fixture-outage', offline });
    },
    delayEose(ms) { eoseDelay = ms; mark({ t: 'fixture-eose-delay', ms }); },
    dispose() { wss.removeListener('connection', connect); for (const timer of timers) clearTimeout(timer); timers.clear(); },
  };
}
