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
  const wake = () => {
    if (document.visibilityState !== 'visible') return;
    deadline = performance.now() + TIMEOUT;
    send({ t: 'heartbeat', wake: true });
    rejoin();
  };
  const timer = setInterval(() => {
    const now = performance.now(), wall = Date.now();
    // Some monotonic clocks pause across system sleep. Give a delayed page
    // one fresh probe before replacing a Worker that may already be answering.
    const delayed = Math.max(now - lastPoll, wall - lastWall) >= TIMEOUT;
    lastPoll = now;
    lastWall = wall;
    if (delayed && !probingAfterPause) {
      deadline = now + TIMEOUT;
      probingAfterPause = true;
    }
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
