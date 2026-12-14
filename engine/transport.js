import { sharedHost, brokerHost } from './transport-host.js';
import { watchLifecycle, followCheckpoint, admissionTimers } from './transport-lifecycle.js';
import { createAvatarReads } from './transport-avatars.js';
const publicSigningActions = new Set([
  'publish', 'follow', 'mute', 'bookmark', 'profile.save', 'relays.save',
  'servers.save', 'channel.join', 'channel.save',
]);
export function workerTransport(options = {}) {
  const namespace = `lava89-engine-v1:${import.meta.url}`;
  let receive = () => {}, closed = false, connection = 0;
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
  const admission = new Map(); // one per action still held by startup or unsent
  const send = (msg, transfer=[]) => host.send(msg, transfer);
  const checkpoint = followCheckpoint(pending, msg => readsReady && send(msg), msg => receive(msg), req => expireWait(req));
  const { finishWait, startWait, allowDispatch, authorize, expireWait } = admissionTimers(
    admission, pending, unsent, startup, msg => readsReady && send(msg), msg => receive(msg),
  );
  const dispatchActions = () => {
    for (const [req, action] of unsent) {
      if (allowDispatch(req) && send(action)) {
        if (!pending.get(req)?.key) finishWait(req);
        unsent.delete(req);
      }
    }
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
    ++connection;
    clearTimeout(stopTimer);
    lifecycle.clearProbe();
    readsReady=false;
    checkpoint.stop();
    const lostReads = [...zapReads.values()];
    zapReads.clear();
    for (const msg of started ? lostReads : []) failedRead(msg, 'network');
    if (!started) for (const msg of lostReads) zapReads.set(msg.req, msg);
    for (const [req, action] of started ? pending : []) {
      if (unsent.has(req)) continue;
      if (action.signed && action.key) { checkpoint.follow(action, action.key); continue; }
      if (action.note && (action.key || action.awaitingPageSignature)) {
        if (action.grant) action.resolving = true;
        unsent.set(req, action.note);
        startWait(req);
        continue;
      }
      finishWait(req); pending.delete(req);
      receive({ t: 'result', req, ok: false, error: { code: 'offline' } });
    }
    checkpoint.poll();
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
    if (msg.t === 'reconnect') { host.replace(false); return; }
    if (msg.t === 'ready') {
      clearTimeout(stopTimer);
      replay();
      if (!started) {
        started = true;
        for (const [msg, transfer] of startup.splice(0)) {
          if (allowDispatch(msg.req) && send(msg, transfer) && !pending.get(msg.req)?.key) finishWait(msg.req);
        }
      }
      if (!readsReady) { readsReady=true; for (const msg of [...zapReads.values()]) send(msg); }
      dispatchActions();
      checkpoint.poll();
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
    if (msg.t === 'note.outbox' && msg.admission) return checkpoint.admit(msg.admission, finishWait, authorize);
    if (msg.t === 'note.outbox' && msg.keys) {
      // A fresh Worker's empty cache cannot clear the composer's same-key watch.
      const unresolved = [...pending.values()].filter(a => a.grant && !a.signed && a.account === msg.account);
      if (unresolved.length)
        msg = { ...msg, keys: msg.keys.filter(key => !unresolved.some(a => a.key === key)) };
    }
    const action = pending.get(msg.req);
    if (msg.t === 'result' && !msg.ok && action?.resolving && !action.signed && !msg.id)
      return expireWait(msg.req);
    if (action && ['sign','publish.signed','result'].includes(msg.t)) finishWait(msg.req);
    if (msg.t === 'sign' && (msg.actionReq ?? msg.req) === msg.req && action?.note) {
      action.awaitingPageSignature = true;
      action.unsigned = msg.event;
    }
    if (msg.t === 'sign.cancel' && action) action.note = undefined;
    if (msg.t === 'publish.signed' && action) {
      if (action.signed === msg.id) return;
      action.note = action.unsigned = undefined;
      action.signed = msg.id;
    }
    if (msg.t === 'result' || (msg.t === 'delivery' && action?.signed && msg.relays.some((relay) => relay.state === 'ok')))
      pending.delete(msg.req);
    if (msg.t === 'zap.quote' && msg.quote.phase !== 'loading' || msg.t === 'zap.receipts' && msg.page.phase !== 'loading') zapReads.delete(msg.req);
    checkpoint.receive(msg);
    avatars.receive(msg);
    receive(msg.t === 'ready' && !host.direct() ? { ...msg, indirect: true } : msg);
  };
  // The package rewrites these URLs before bundling the transport helpers.
  const shared = !options.dedicated && typeof SharedWorker !== 'undefined';
  const workerUrl = new URL(shared ? 'shared.js' : 'worker.js', import.meta.url);
  const host = (shared ? sharedHost : brokerHost)(namespace, message, reconnect, workerUrl);
  const replaceEngine = () => host.replace(true);
  // Start a fresh engine right after a trap. Back off if it keeps stopping.
  let stops = 0, lastStop = -Infinity, stopTimer;
  const stoppedEngine = () => {
    const now = performance.now();
    stops = now - lastStop < 60_000 ? stops + 1 : 0;
    lastStop = now;
    clearTimeout(stopTimer);
    const stopped = connection;
    stopTimer = setTimeout(() => { if (!closed && stopped === connection) replaceEngine(); }, stops ? Math.min(60_000, 1000 * 4 ** (stops - 1)) : 100);
  };
  const lifecycle = watchLifecycle(send, replaceEngine, host.rejoin);
  const close = () => {
    if (closed) return;
    send({ t: 'detach' });
    closed = true;
    lifecycle.close();
    clearTimeout(stopTimer);
    removeEventListener('pagehide',pagehide);
    host.close(); checkpoint.stop();
    for (const req of admission.keys()) finishWait(req);
    privateSubs.clear(); subs.clear(); pending.clear(); unsent.clear(); zapReads.clear(); avatars.close(); startup.length=0;
  };
  const pagehide = (event) => { if (!event.persisted) close(); };
  addEventListener('pagehide', pagehide);
  return {
    post(msg, transfer=[]) {
      if (closed || avatars.post(msg)) return;
      if (msg.t === 'signed') checkpoint.capture(msg);
      if (msg.t === 'note.discard') {
        for (const [req, item] of pending) {
          if (item.account !== msg.account || item.key !== msg.key || item.signed) continue;
          if (item.grant && item.note) {
            item.discard = item.resolving = true;
            if (admission.get(req)?.retry) continue;
          }
          if (admission.has(req) || item.resolving) expireWait(req);
        }
      }
      if (msg.t === 'action.window' && msg.op === 'cancel' && unsent.get(msg.req)?.op === 'stage') {
        finishWait(msg.req);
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
          finishWait(msg.req);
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
        const publicSigning = msg.t === 'act' && publicSigningActions.has(msg.action.a);
        if (publicSigning) {
          msg = { ...msg, signingTiming: {
            at: performance.timeOrigin + performance.now(),
            hidden: document.visibilityState === 'hidden',
            boot: !started,
            restart: started && !readsReady,
          } };
        }
        if (note && !msg.action.what.draft?.channel && !msg.action.what.draft?.longForm)
          Object.assign(pendingAction, { note: structuredClone(msg), account: msg.action.as, key: msg.action.what.noteKey });
        startWait(msg.req);
        if(!started) {startup.push([pendingAction.note ?? msg,transfer]);return;}
        if (publicSigning || msg.t === 'action.window') {
          const queued = structuredClone(msg);
          if (readsReady && lifecycle.recent() && send(queued)) {
            if (!pendingAction.key) finishWait(msg.req);
            return;
          }
          unsent.set(msg.req, queued);
          if (readsReady) lifecycle.probe();
          return;
        }
        if (!readsReady || !send(msg, transfer)) expireWait(msg.req);
        else finishWait(msg.req);
        return;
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
