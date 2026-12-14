// The page watches its Worker port. Only a browser wake asks the shared relay owner
// to verify its sockets. Periodic port heartbeats must not create relay traffic.
const INTERVAL = 20_000, TIMEOUT = 60_000;
// A local round trip uses the Worker queue, with no relay or signer wait. A Worker deep in a long turn (a large plan or
// write after the app has been open a while) answers late but is alive; replacing it failed every pending post and
// reaction as offline and dropped every relay socket (owner Posts 213423, 220452). So a probe replaces the port only
// after ACTION_SILENCE with no message of any kind from it; any message proves the port still runs, and the reply
// follows in order.
const ACTION_TIMEOUT = 500, ACTION_SILENCE = 8_000;
export function watchLifecycle(send, replace, rejoin) {
  let lastPoll = performance.now(), lastWall = Date.now();
  let deadline = lastPoll + TIMEOUT, probingAfterPause = false;
  let nextProbe = 0, probe, actionTimer;
  const clearProbe = () => {
    clearTimeout(actionTimer);
    probe = undefined;
  };
  const replacePort = () => {
    clearProbe();
    replace();
  };
  let heard = performance.now(), heardWall = Date.now();
  const answered = (reply) => {
    heard = performance.now();
    heardWall = Date.now();
    deadline = heard + TIMEOUT;
    probingAfterPause = false;
    if (probe === undefined || reply !== probe) return false;
    clearProbe();
    return true;
  };
  const paused = (now, wall) => Math.max(now - lastPoll, wall - lastWall) >= TIMEOUT;
  const allowProbeAfterPause = (now, delayed) => {
    if (delayed && !probingAfterPause) {
      deadline = now + TIMEOUT;
      probingAfterPause = true;
    }
  };
  const wake = () => {
    if (document.visibilityState !== 'visible') return;
    // Visibility is not evidence of a responsive port. Only a real timer gap
    // warrants one fresh grace period; repeated wakes cannot postpone recovery.
    const now = performance.now();
    allowProbeAfterPause(now, paused(now, Date.now()));
    send({ t: 'heartbeat', wake: true });
    rejoin();
  };
  const timer = setInterval(() => {
    const now = performance.now(), wall = Date.now();
    // Some monotonic clocks pause across system sleep. Give a delayed page
    // one fresh probe before replacing a Worker that may already be answering.
    const delayed = paused(now, wall);
    lastPoll = now;
    lastWall = wall;
    allowProbeAfterPause(now, delayed);
    if (now > deadline) {
      deadline = now + TIMEOUT;
      probingAfterPause = false;
      replacePort();
    }
    send(delayed && document.visibilityState === 'visible'
      ? { t: 'heartbeat', wake: true } : { t: 'heartbeat' });
  }, INTERVAL);
  const show = (event) => { if (event.persisted) wake(); };
  document.addEventListener('visibilitychange', wake);
  document.addEventListener('resume', wake);
  addEventListener('pageshow', show);
  addEventListener('online', wake);
  return {
    answered,
    clearProbe,
    // A message within one probe interval proves the port runs as well as a probe reply would, so an action can go now
    // instead of queueing a heartbeat behind a busy Worker and then queueing itself (owner Post 211862).
    recent() {
      return probe === undefined && !probingAfterPause &&
        performance.now() - heard < ACTION_TIMEOUT && Date.now() - heardWall < ACTION_TIMEOUT;
    },
    probe() {
      if (probe !== undefined) return;
      probe = ++nextProbe;
      let start = performance.now(), wall = Date.now(), lastSent = start, retries = 0;
      heard = Math.max(heard, start); // Silence counts from the probe: an idle port has had nothing to say.
      const check = () => {
        const now = performance.now();
        // A paused page may run this timer before it delivers a queued reply: one more turn.
        const late = Math.max(now - start, Date.now() - wall) >= ACTION_TIMEOUT * 2;
        start = now;
        wall = Date.now();
        if (late || now - heard < ACTION_SILENCE) {
          if (!late && retries < 3 && now - lastSent >= 2_000 && heard > lastSent) {
            lastSent = now;
            retries++;
            send({t:'heartbeat', probe});
          }
          actionTimer = setTimeout(check, ACTION_TIMEOUT);
          return;
        }
        deadline = now + TIMEOUT;
        probingAfterPause = false;
        replacePort();
      };
      actionTimer = setTimeout(check, ACTION_TIMEOUT);
      send({ t: 'heartbeat', probe });
    },
    close() {
      clearProbe();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('resume', wake);
      removeEventListener('pageshow', show);
      removeEventListener('online', wake);
    },
  };
}

// The fallback brokers all traffic through its lock-owning document. Release
// ownership before the browser suspends that document's message loop.
export function electWhileRunnable(name, start, retire) {
  let request, release;
  const join = () => {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    navigator.locks.request(name, { signal: controller.signal }, async () => {
      if (request !== controller) return;
      const held = new Promise((done) => { release = done; });
      start();
      await held;
    }).catch((error) => { if (error.name !== 'AbortError') throw error; });
  };
  const leave = () => {
    if (release) {
      retire();
      release();
      release = undefined;
    }
    request?.abort();
    request = undefined;
  };
  document.addEventListener('freeze', leave);
  document.addEventListener('resume', join);
  join();
  return () => {
    document.removeEventListener('freeze', leave);
    document.removeEventListener('resume', join);
    leave();
  };
}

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

export function admissionTimers(admission, pending, unsent, startup, send, receive) {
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
  return { finishWait, startWait, allowDispatch, authorize, expireWait };
}
