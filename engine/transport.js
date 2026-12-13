import { electWhileRunnable, watchLifecycle } from './transport-lifecycle.js';
import { createAvatarReads } from './transport-avatars.js';
// Recovery requires an actual owner port. Never bridge through BroadcastChannel.
const followCare = (msg) => msg?.t === 'follow-care.start' || msg?.t === 'follow-care.cancel' || msg?.t === 'follow-care.state';
const publicSigningActions = new Set([
  'publish', 'follow', 'mute', 'bookmark', 'profile.save', 'relays.save',
  'servers.save', 'channel.join', 'channel.save',
]);
const NOTE_START_WAIT_MS = 15_000;
export function workerTransport(options = {}) {
  const client = crypto.randomUUID();
  const namespace = `lava89-engine-v1:${import.meta.url}`;
  let receive = () => {}, closed = false, port, worker, release, epoch;
  let connection = 0, join, replacingFollower;
  let config, relays = options.relayBootstrap ?? (options.relays ? { t: 'relays', relays: options.relays } : undefined), hint;
  const privateSubs = new Map(); // at most 32 private subscriptions
  const subs = new Map(); // bounded by engine's 128-subscription limit
  let started=false, readsReady=false;
  const zapReads = new Map(); // at most 16 finite reads / 64 KiB JSON, released on reconnect/close
  const failedRead = (msg, error) => receive(msg.t === 'zap.quote'
    ? { t: msg.t, req: msg.req, quote: { target: msg.query.target, phase: 'failed', error, recipients: [] } }
    : { t: msg.t, req: msg.req, page: { target: msg.query.target, phase: 'failed', error, coverage: 'failed', page: null } });
  const startup=[]; // at most 64 actions before the first ready
  const pending = new Map(); // bounded by engine's action limit
  const unsent = new Map(); // subset of pending, held until the route is confirmed
  const noteStartTimers = new Map(); // one per note still held by startup or unsent
  const send = (msg, transfer=[]) => port?.postMessage(msg,transfer);
  const finishNoteStart = (req) => {
    clearTimeout(noteStartTimers.get(req)?.timer);
    noteStartTimers.delete(req);
  };
  const expireNoteStart = (req) => {
    finishNoteStart(req);
    unsent.delete(req);
    pending.delete(req);
    const at = startup.findIndex(([msg]) => msg.t === 'act' && msg.req === req);
    if (at >= 0) startup.splice(at, 1);
    // No Worker received a signature for this draft. A manual retry is safe.
    receive({ t: 'result', req, ok: false, error: { code: 'internal' } });
  };
  const startNoteWait = (req) => {
    noteStartTimers.set(req, {
      at: performance.now() + NOTE_START_WAIT_MS,
      wall: Date.now() + NOTE_START_WAIT_MS,
      timer: setTimeout(() => expireNoteStart(req), NOTE_START_WAIT_MS),
    });
  };
  const allowDispatch = (req) => {
    const waiting = noteStartTimers.get(req);
    if (!waiting) return true;
    // A resumed page can receive ready before it runs its expired timers.
    if (performance.now() >= waiting.at || Date.now() >= waiting.wall) {
      expireNoteStart(req);
      return false;
    }
    finishNoteStart(req);
    return true;
  };
  const dispatchActions = () => {
    for (const [req, action] of unsent) if (allowDispatch(req)) send(action);
    unsent.clear();
  };
  const avatars = createAvatarReads(send, (message) => receive(message));
  const replay = () => {
    // Read the actual document too: a frozen page may retain its last visible hint.
    const hidden = document.visibilityState === 'hidden' || hint?.hint.pageHidden;
    const restoredHint = hidden ? { t: 'hint', hint: { visibleSubs: [], idle: false, saveData: false, ...hint?.hint, pageHidden: true } } : hint;
    if (restoredHint) send(restoredHint);
    if (config) send(config);
    if (relays) send(relays);
    avatars.replay(hidden);
    for (const state of subs.values()) {
      const visible = !hidden && (hint ? hint.hint.visibleSubs.includes(state.open.sub) : state.open.visible ?? true);
      const open = !visible || state.open.query.privateLists ? { ...state.open, visible } : state.open;
      const { window } = state;
      state.seekPending = window?.anchor?.month !== undefined;
      send(window?.anchor?.key !== undefined ? { ...open, window } : open);
      if (window && window.anchor?.key === undefined && !state.seekPending) send(window);
      if (visible && state.references) send(state.references);
    }
    if (restoredHint && subs.size) send(restoredHint); // reopened subscriptions now exist for focus routing
    for (const state of privateSubs.values()) {
      send({ ...state.open, visible: state.visible?.visible ?? state.open.visible ?? true });
    }
  };
  const reconnect = () => {
    lifecycle.clearProbe();
    readsReady=false;
    const lostReads = [...zapReads.values()];
    zapReads.clear();
    for (const msg of started ? lostReads : []) failedRead(msg, 'network');
    if (!started) for (const msg of lostReads) zapReads.set(msg.req, msg);
    for (const [req, action] of started ? pending : []) {
      if (unsent.has(req)) continue;
      if (action.note && action.awaitingPageSignature) {
        // The retiring port asked this page to sign and received no reply. It
        // cannot have checkpointed the note. Retain the original draft once.
        unsent.set(req, action.note);
        action.note = undefined;
        startNoteWait(req);
        continue;
      }
      pending.delete(req);
      receive({ t: 'result', req, ok: false, error: { code: 'offline' } });
    }
    receive({ t: 'reconnect' });
  };
  const message = (msg, generation = connection) => {
    const live = () => !closed && generation === connection;
    if (!live()) return;
    if (lifecycle.answered(msg.t === 'heartbeat' ? msg.probe : undefined) && readsReady) dispatchActions();
    if (msg.t === 'heartbeat') return;
    if (msg.t === 'engine.stopped') {
      console.error('lava89 engine stopped: ' + msg.reason);
      stoppedEngine();
      return;
    }
    if (msg.t === 'reconnect') {
      if (!channel) { port.close(); connectShared(); }
      else if (worker) { peers.get(client)?.close(); peers.delete(client); attachLocal(); }
      else { replacingFollower ??= epoch; epoch = undefined; greet(true); }
      reconnect(); return;
    }
    if (msg.t === 'ready') {
      replay();
      if (!started) {
        started = true;
        for (const [msg, transfer] of startup.splice(0)) {
          if (allowDispatch(msg.req)) send(msg, transfer);
        }
      }
      if (!readsReady) { readsReady=true; for (const msg of [...zapReads.values()]) send(msg); }
      dispatchActions();
    }
    if (msg.t === 'rows') {
      const reading = subs.get(msg.sub)?.reading;
      if (reading && (reading.key === null || msg.rows.some((r) => r.key === reading.key))) send(reading);
    }
    if (msg.t === 'timeline') {
      const state = subs.get(msg.sub);
      if (state?.seekPending && msg.timeline.supported) {
        state.seekPending = false;
        send(state.window);
      }
    }
    const action = pending.get(msg.req);
    if (msg.t === 'sign' && (msg.actionReq ?? msg.req) === msg.req && action?.note)
      action.awaitingPageSignature = true;
    if (msg.t === 'sign.cancel' && action) action.note = undefined;
    if (msg.t === 'publish.signed' && action) {
      action.note = undefined;
      action.signed = true;
    }
    if (msg.t === 'result' || (msg.t === 'delivery' && action?.signed && msg.relays.some((relay) => relay.state === 'ok')))
      pending.delete(msg.req);
    if (msg.t === 'zap.quote' && msg.quote.phase !== 'loading' || msg.t === 'zap.receipts' && msg.page.phase !== 'loading') zapReads.delete(msg.req);
    avatars.receive(msg);
    receive(msg.t === 'ready' && !worker ? { ...msg, indirect: true } : msg);
  };
  let channel, peers, attachLocal, restartLeader, greet;
  const connectShared = () => {
    const generation = ++connection;
    const current = worker = new SharedWorker(new URL('shared.js', import.meta.url), { type: 'module', name: namespace });
    const currentPort = port = current.port;
    currentPort.onmessage = (e) => void message(e.data, generation);
    currentPort.start();
    current.onerror = () => {
      if (!closed && generation === connection) {
        currentPort.close(); connectShared(); reconnect();
      }
    };
  };
  if (!options.dedicated && typeof SharedWorker !== 'undefined') connectShared();
  else {
    if (!navigator.locks || !globalThis.BroadcastChannel) throw new Error('Web Locks and BroadcastChannel required');
    channel = new BroadcastChannel(namespace);
    peers = new Map(); // max 32, matching Rust port ownership
    greet = (leaderChanged = false) => {
      if (replacingFollower && join && !leaderChanged) return;
      join = crypto.randomUUID();
      channel.postMessage({ hello: true, from: client, join, replace: replacingFollower });
    };
    const attach = (id, request, replace) => {
      if (replace === epoch) { peers.get(id)?.close(); peers.delete(id); }
      if (!peers.has(id)) {
        if (peers.size >= 32) return;
        const pair = new MessageChannel(), owner = worker, ownerEpoch = epoch;
        peers.set(id, pair.port1);
        pair.port1.onmessage = (e) => {
          if (closed || worker !== owner || epoch !== ownerEpoch || peers.get(id) !== pair.port1) return;
          if (followCare(e.data)) return;
          // Authorization URLs may carry tokens. A BroadcastChannel is not a private port.
          if (e.data.t === 'signer.auth') {
            pair.port1.postMessage({ t: 'signer.auth.cancel', id: e.data.id, reason: 'unsupported' });
            return;
          }
          channel.postMessage({ to: id, epoch: ownerEpoch, msg: e.data });
          if(e.data.t==='reconnect') {pair.port1.close();peers.delete(id);}
        };
        owner.postMessage({ t: 'connect' }, [pair.port2]);
      }
      if (request) channel.postMessage({ to: id, epoch, welcome: true, join: request });
    };
    attachLocal = () => {
      const pair=new MessageChannel(), generation=++connection;
      peers.get(client)?.close();
      peers.set(client,pair.port1);
      pair.port1.onmessage=(e)=>void message(e.data,generation);
      worker.postMessage({t:'connect'},[pair.port2]);
    };
    port = { postMessage: (msg, transfer=[]) => {
      if (worker) {
        if (!peers.has(client)) attachLocal();
        peers.get(client)?.postMessage(msg,transfer);
      } else if (epoch && !followCare(msg)) channel.postMessage({ from: client, epoch, msg:transfer.length?structuredClone(msg,{transfer}):msg });
    } };
    channel.onmessage = (e) => {
      const data = e.data;
      if (closed || followCare(data.msg)) return;
      if (data.hello && worker && typeof data.join === 'string' && data.join.length <= 128)
        attach(data.from, data.join, data.replace);
      if (data.leader && !worker) greet(true);
      if (!worker && data.to === client) {
        if (data.welcome && join && data.join === join && typeof data.epoch === 'string') {
          join = undefined;
          if (data.epoch !== epoch) {
            epoch = data.epoch;
            ++connection;
            if (!replacingFollower) reconnect();
            replacingFollower = undefined;
          }
        }
        if (data.msg && epoch && data.epoch === epoch) void message(data.msg, connection);
      }
      if (worker && data.from && data.msg && data.epoch === epoch) {
        attach(data.from);
        peers.get(data.from)?.postMessage(data.msg);
        if (data.msg.t === 'detach') { peers.get(data.from)?.close(); peers.delete(data.from); }
      }
    };
    const retire = () => {
      ++connection;
      worker?.terminate();
      worker = undefined;
      for (const peer of peers.values()) peer.close();
      peers.clear();
      epoch = undefined;
      join = undefined;
      replacingFollower = undefined;
      restartLeader = undefined;
    };
    release = electWhileRunnable(namespace, () => {
      const start = () => {
        retire();
        epoch = crypto.randomUUID();
        worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
        restartLeader = start;
        attachLocal();
        channel.postMessage({ leader: true, epoch });
        reconnect();
      };
      start();
    }, retire);
    if (!worker) greet();
  }
  const replaceEngine = () => {
    if (restartLeader) restartLeader();
    else message({ t: 'reconnect' });
  };
  // Start a fresh engine right after a trap. Back off if it keeps stopping.
  let stops = 0, lastStop = -Infinity, stopTimer;
  const stoppedEngine = () => {
    const now = performance.now();
    stops = now - lastStop < 60_000 ? stops + 1 : 0;
    lastStop = now;
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => { if (!closed) replaceEngine(); }, stops ? Math.min(60_000, 1000 * 4 ** (stops - 1)) : 100);
  };
  const lifecycle = watchLifecycle(send, replaceEngine, () => { if (channel && !worker) greet(); });
  const close = () => {
    if (closed) return;
    send({ t: 'detach' });
    closed = true;
    lifecycle.close();
    clearTimeout(stopTimer);
    removeEventListener('pagehide',pagehide);
    port?.close?.();
    release?.(); channel?.close();
    for (const req of noteStartTimers.keys()) finishNoteStart(req);
    privateSubs.clear(); subs.clear(); pending.clear(); unsent.clear(); zapReads.clear(); avatars.close(); startup.length=0;
  };
  const pagehide = (event) => { if (!event.persisted) close(); };
  addEventListener('pagehide', pagehide);
  return {
    post(msg, transfer=[]) {
      if (closed || avatars.post(msg)) return;
      if (msg.t === 'signed') {
        const action = pending.get(msg.req);
        if (action) action.note = undefined;
      }
      if (msg.t === 'action.window' && msg.op === 'cancel' && unsent.get(msg.req)?.op === 'stage') {
        unsent.delete(msg.req);
        pending.delete(msg.req);
        receive({ t: 'result', req: msg.req, ok: false, error: { code: 'cancelled' } });
        return;
      }
      if (msg.t === 'zap.close' && zapReads.delete(msg.req)) { if (readsReady) send(msg); return; }
      if (msg.t === 'zap.quote' || msg.t === 'zap.receipts') {
        if (zapReads.has(msg.req) || pending.has(msg.req)) return;
        if (zapReads.size >= 16) { failedRead(msg, 'too-large'); return; }
        let queued;
        try {
          const json = JSON.stringify(msg);
          if (!json || json.length > 4096 || new TextEncoder().encode(json).length > 4096) { failedRead(msg, 'too-large'); return; }
          queued = JSON.parse(json); // Own a bounded snapshot, like postMessage itself.
        } catch { failedRead(msg, 'rejected'); return; }
        zapReads.set(msg.req, queued);
        if (readsReady) send(queued);
        return;
      }
      if (!started && (msg.t === 'upload.cancel' || msg.t === 'zap.close')) {
        const kinds = msg.t === 'upload.cancel' ? ['upload'] : ['zap.invoice', 'wallet.pay'];
        const at = startup.findIndex(([action]) => action.t === 'act' && action.req === msg.req && kinds.includes(action.action.a));
        if (at >= 0) {
          startup.splice(at, 1);
          pending.delete(msg.req);
          receive({ t: 'result', req: msg.req, ok: false, cancelled: true });
          return;
        }
      }
      if (msg.t === 'dm.open' && (privateSubs.has(msg.sub)||privateSubs.size<32)) privateSubs.set(msg.sub,{open:msg});
      if (msg.t === 'dm.visible' && privateSubs.has(msg.sub)) privateSubs.get(msg.sub).visible=msg;
      if (msg.t === 'dm.close') privateSubs.delete(msg.sub);
      if (msg.t === 'configure') config = msg;
      if (msg.t === 'relays') relays = msg;
      if (msg.t === 'hint') hint = msg;
      if (msg.t === 'open' && (subs.has(msg.sub)||subs.size<128)) {
        subs.set(msg.sub, { open: msg });
        if (readsReady && msg.visible !== false && document.visibilityState === 'visible') lifecycle.probe();
      }
      if (msg.t === 'window' && subs.has(msg.sub)) subs.get(msg.sub).window = msg;
      if (msg.t === 'references') {
        const state = subs.get(msg.sub);
        if (!state || !Array.isArray(msg.ids)) return;
        state.references = { t: 'references', sub: msg.sub, ids: msg.ids.slice(0, 32).filter(id => typeof id === 'string' && id.length <= 2048) };
        msg = state.references;
      }
      if (msg.t === 'reading') {
        const state = subs.get(msg.sub);
        if (!state || (msg.key !== null && (typeof msg.key !== 'string' || msg.key.length > 256))) return;
        state.reading = { t: 'reading', sub: msg.sub, key: msg.key };
      }
      if (msg.t === 'close') subs.delete(msg.sub);
      if (msg.t === 'act' || (msg.t === 'action.window' && (msg.op === 'stage' || msg.op === 'retry'))) {
        if(pending.has(msg.req)||zapReads.has(msg.req))return;
        if(pending.size>=64) {receive({t:'result',req:msg.req,ok:false,error:{code:'internal'}});return;}
        const pendingAction = {};
        pending.set(msg.req, pendingAction);
        const note = msg.t === 'act' && msg.action.a === 'publish' && msg.action.what.k === 'note';
        if (note) startNoteWait(msg.req);
        const publicSigning = msg.t === 'act' && publicSigningActions.has(msg.action.a);
        if (publicSigning) {
          msg = { ...msg, signingTiming: {
            at: performance.timeOrigin + performance.now(),
            hidden: document.visibilityState === 'hidden',
            boot: !started,
            restart: started && !readsReady,
          } };
        }
        if(!started) {startup.push([msg,transfer]);return;}
        if (publicSigning || msg.t === 'action.window') {
          const queued = structuredClone(msg);
          if (note) pendingAction.note = queued;
          if (readsReady && lifecycle.recent()) {
            finishNoteStart(msg.req);
            send(queued);
            return;
          }
          unsent.set(msg.req, queued);
          if (readsReady) lifecycle.probe();
          return;
        }
      }
      send(msg,transfer);
    },
    listen(fn) { receive = fn; },
    close,
  };
}
export function createMockEngine(post) {
  const transport = workerTransport();
  transport.listen(post);
  return { handle: (msg) => transport.post(msg), dispose: () => transport.close() };
}
