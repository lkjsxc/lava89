// The page watches its Worker port. Only a browser wake asks the shared relay owner
// to verify its sockets. Periodic port heartbeats must not create relay traffic.
const INTERVAL = 20_000, TIMEOUT = 60_000;
export function watchLifecycle(send, replace, rejoin) {
  let lastPoll = performance.now(), lastWall = Date.now();
  let deadline = lastPoll + TIMEOUT, probingAfterPause = false;
  const answered = () => {
    deadline = performance.now() + TIMEOUT;
    probingAfterPause = false;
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
      replace();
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
    close() {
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
