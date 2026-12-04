// Observe actual Worker traffic and first frame; only test instrumentation.
export function trace() {
  const log = [];
  let start = null;
  globalThis.fastTrace = {
    begin() {
      log.length = 0;
      start = null;
    },
    read() {
      return { start, log: [...log] };
    },
  };
  const record = (dir, m) => {
    if (start === null || !m?.t) return;
    if (['open', 'window', 'hint', 'rows', 'patch', 'state'].includes(m.t))
      log.push({
        dir,
        t: m.t,
        sub: m.sub,
        source: m.query?.source,
        target: m.query?.id,
        phase: m.state?.phase,
        ids:
          m.rows?.map((r) => r.id ?? r.key) ??
          m.ops?.flatMap((o) => o.rows?.map((r) => r.id ?? r.key) ?? [o.row?.id ?? o.key]),
        at: performance.now() - start,
      });
  };
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (m, ...args) {
    record('out', m);
    return post.call(this, m, ...args);
  };
  // Observe messages before the app's onmessage handler, including the dedicated fallback's channel.
  for (const name of ['SharedWorker', 'MessageChannel']) {
    const Native = globalThis[name];
    if (!Native) continue;
    globalThis[name] = class extends Native {
      constructor(...args) {
        super(...args);
        for (const port of name === 'SharedWorker' ? [this.port] : [this.port1, this.port2])
          port.addEventListener('message', (e) => record('in', e.data));
      }
    };
  }
  let armed = false;
  globalThis.fastTrace.arm = () => {
    armed = true;
  };
  addEventListener(
    'click',
    () => {
      if (!armed) return;
      armed = false;
      start = performance.now();
      const poll = () => {
        const v = document.querySelector('.view[data-kind="thread"]:not([hidden]) .th-focus');
        if (v && v.getBoundingClientRect().width && v.querySelector('.text, .content')) {
          log.push({
            dir: 'paint',
            t: 'focus',
            id: v.dataset.note,
            at: performance.now() - start,
            top: v.getBoundingClientRect().top,
            skeleton: Boolean(v.parentElement.querySelector('.tskel.focus')),
          });
        } else if (performance.now() - start < 15000) requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    },
    true,
  );
}
