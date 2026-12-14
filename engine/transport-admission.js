const publicSigningActions = new Set([
  'publish', 'follow', 'mute', 'bookmark', 'profile.save', 'relays.save',
  'servers.save', 'channel.join', 'channel.save',
]);

// Follow the same durable key after an owner change. A checkpoint alone
// reports the id. Only a stored positive OK can complete the action as sent.
export function followCheckpoint(pending, send, receive, expire) {
  let timer;
  const poll = () => {
    clearTimeout(timer);
    const groups = new Map();
    for (const [req, action] of pending) {
      if (!action.follow) continue;
      if (performance.now() >= action.follow.until || Date.now() >= action.follow.wall) expire(req);
      else {
        const keys=groups.get(action.account) ?? [];
        keys.push(action.follow.key);
        groups.set(action.account,keys);
      }
    }
    if (!groups.size) return;
    for(const [account,keys] of groups)send({ t: 'note.outbox', account,keys });
    timer = setTimeout(poll, 1_000);
  };
  return {
    admit({req,account,key,id,token}, finish, authorize) {
      const action=pending.get(req);
      if (!action || action.account!==account || action.key!==key || action.signed) return;
      if (!id) return authorize(req,token);
      finish(req);
      action.signed = id;
      action.note = action.unsigned = undefined;
      if (action.discard) send({ t: 'note.discard', account, key });
      receive({ t: 'publish.signed', req, id });
      this.follow(action, key);
      poll();
    },
    filterKeys(msg) {
      // A fresh Worker's empty cache cannot clear the composer's same-key watch.
      const unresolved = new Set();
      for (const action of pending.values()) {
        if (action.grant && !action.signed && action.account === msg.account) unresolved.add(action.key);
      }
      return unresolved.size ? { ...msg, keys: msg.keys.filter(key => !unresolved.has(key)) } : msg;
    },
    capture(msg) {
      const action = pending.get(msg.req);
      if (action?.note) {
        const what = action.note.action.what;
        if (what.noteKey && action.unsigned && msg.event && !msg.error &&
            action.unsigned.length + msg.event.length <= 2 * 1024 * 1024) {
          what.handoff = { unsigned: action.unsigned, signed: msg.event };
        } else action.note = undefined;
      }
    },
    follow(action, key) {
      action.follow ??= { key, until: performance.now() + 60_000, wall: Date.now() + 60_000 };
    },
    poll,
    receive(msg) {
      if (msg.t !== 'note.outbox') return;
      for (const [req, action] of pending) {
        if (!action.follow) continue;
        const row = msg.statuses.find(status => status.key === action.follow.key && status.account === action.account);
        if (!row || row.committed === false || row.id !== action.signed) continue;
        if (row.phase === 'sending') continue;
        const ok = row.phase === 'sent' && row.delivery.some(d => d.state === 'ok');
        pending.delete(req);
        receive({ t: 'result', req, id: row.id, ok, delivery: row.delivery,
          ...(!ok && { error: { code: row.phase === 'retrying' ? 'offline' : 'rejected' } }) });
      }
    },
    stop() { clearTimeout(timer); },
  };
}

export function createAdmission(pending, unsent, startup, send, receive) {
  const admission = new Map(); // At most one deadline or retry per pending action (64).
  const finishWait = (req) => {
    clearTimeout(admission.get(req)?.timer);
    admission.delete(req);
    unsent.delete(req);
  };
  const expireWait = (req, absent = false) => {
    const action = pending.get(req);
    if (!action) return;
    if (admission.has(req) && action.key) send({ t: 'note.cancel', req });
    finishWait(req);
    // A successor timing out on the original lock cannot settle the request.
    // Keep one timer per retained action, released by finishWait or close.
    if (action.resolving && action.note && !action.signed && !absent) {
      action.delay = Math.min(15_000, (action.delay || 500) * 2);
      const timer = setTimeout(() => {
        finishWait(req);
        startWait(req);
        if (!send(action.note)) unsent.set(req, action.note);
      }, action.delay);
      admission.set(req, { timer, retry: true });
      return;
    }
    pending.delete(req);
    const at = startup.findIndex(([msg]) => msg.req === req);
    if (at >= 0) startup.splice(at, 1);
    receive({ t: 'result', req, ok: false,
      ...(action.discard ? { cancelled: true } : { error: { code: 'internal' } }) });
  };
  const startWait = (req) => {
    if (admission.has(req)) return;
    const delay = pending.get(req)?.key ? 60_000 : 15_000;
    admission.set(req, {
      at: performance.now() + delay,
      wall: Date.now() + delay,
      timer: setTimeout(() => expireWait(req), delay),
    });
  };
  const allowDispatch = (req) => {
    const waiting = admission.get(req);
    if (!waiting) return true;
    if (waiting.retry) return false;
    // A resumed page can receive ready before it runs its expired timers.
    if (performance.now() >= waiting.at || Date.now() >= waiting.wall) {
      expireWait(req);
      return false;
    }
    return true;
  };
  const authorize = (req, token) => {
    const wait = admission.get(req);
    if (!wait || !allowDispatch(req)) return;
    const action = pending.get(req);
    const grant = action.grant ?? { at: wait.at, wall: wait.wall };
    // A new prepared slot proves absence while holding the same draft lock.
    // It cannot extend the original consent or override a discard.
    if (action.discard || performance.now() >= grant.at || Date.now() >= grant.wall)
      return expireWait(req, true);
    if (send({ t: 'note.authorize', req, token, deadline: grant.wall })) {
      action.grant = grant;
      action.resolving = false;
      finishWait(req);
    }
  };
  const prepare = (msg, started, readsReady) => {
    const action = {};
    pending.set(msg.req, action);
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
      Object.assign(action, { note: structuredClone(msg), account: msg.action.as, key: msg.action.what.noteKey });
    startWait(msg.req);
    return { command: msg, publicSigning, action };
  };
  const discard = (msg) => {
    for (const [req, item] of pending) {
      if (item.account !== msg.account || item.key !== msg.key || item.signed) continue;
      if (item.grant && item.note) {
        item.discard = item.resolving = true;
        if (admission.get(req)?.retry) continue;
      }
      if (admission.has(req) || item.resolving) expireWait(req);
    }
  };
  const resumePending = (checkpoint) => {
    for (const [req, action] of pending) {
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
  };
  const closeWaits = () => {
    for (const req of admission.keys()) finishWait(req);
  };
  return { finishWait, allowDispatch, authorize, expireWait, prepare, discard, resumePending, closeWaits };
}
