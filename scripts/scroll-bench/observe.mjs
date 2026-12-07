// No geometry reads per frame. Snapshot the row and viewport only outside each timed interval.
export function installObserver({ countGeometry = false } = {}) {
  let phase;
  const timelines = new Map();
  const count = (map, key) => { map[key] = (map[key] ?? 0) + 1; };
  if (countGeometry) {
    const bounds = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      if (phase) count(phase.geometry, this.hasAttribute('data-face') ? 'face'
        : this.hasAttribute('data-ref-slot') ? 'reference'
        : this.hasAttribute('data-previews') ? 'preview'
        : this.hasAttribute('data-key') ? 'row' : 'other');
      return bounds.call(this);
    };
  }
  function watchPort(port) {
    port.addEventListener('message', ({ data }) => {
      if (data?.t === 'timeline') {
        timelines.set(data.sub, data.timeline.months.reduce((n, month) => n + month.count, 0));
      }
      if (!phase) return;
      count(phase.messages, data?.t ?? 'unknown');
      if (data?.t === 'rows') phase.rowWindows.push([performance.now(), data.sub, data.rows.length]);
    });
    const post = port.postMessage.bind(port);
    port.postMessage = (data, ...rest) => {
      if (phase) count(phase.outbound, data?.t ?? 'unknown');
      return post(data, ...rest);
    };
  }
  for (const label of ['SharedWorker', 'Worker']) {
    const Ctor = window[label];
    if (!Ctor) continue;
    window[label] = new Proxy(Ctor, { construct(target, args) {
      const worker = Reflect.construct(target, args);
      watchPort(worker.port ?? worker);
      return worker;
    } });
  }
  const observers = [];
  function finish() {
    cancelAnimationFrame(phase.frame);
    for (const obs of observers.splice(0)) obs.disconnect();
    phase.end = performance.mark('scroll-end:' + phase.name).startTime;
    phase.timelineCounts = Object.fromEntries(timelines);
    const { frame, ...result } = phase;
    phase = undefined;
    return result;
  }
  window.scrollProbe = {
    start(name) {
      phase = { name, times: [], messages: {}, outbound: {}, rowWindows: [], mounted: 0, removed: 0,
        scrolls: 0, scrollKinds: {}, longTasks: [], loaf: [],
        ...(countGeometry && { geometry: {} }) };
      const frame = t => { phase.times.push(t); phase.frame = requestAnimationFrame(frame); };
      phase.frame = requestAnimationFrame(frame);
      for (const type of ['longtask', 'long-animation-frame']) {
        if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
        const obs = new PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (type === 'longtask') phase.longTasks.push([e.startTime, e.duration]);
            else phase.loaf.push([e.startTime, e.duration, e.scripts.map(s =>
              [s.invoker, s.sourceURL, s.sourceCharPosition, s.duration, s.forcedStyleAndLayoutDuration])]);
          }
        });
        obs.observe({ type }); observers.push(obs);
      }
      const rows = new MutationObserver(entries => {
        for (const e of entries) {
          for (const node of e.addedNodes) if (node.matches?.('.note[data-key]')) phase.mounted++;
          for (const node of e.removedNodes) if (node.matches?.('.note[data-key]')) phase.removed++;
        }
      });
      for (const list of document.querySelectorAll('.view .list')) rows.observe(list, { childList: true });
      observers.push(rows);
      phase.start = performance.mark('scroll-start:' + name).startTime;
    },
    finish,
  };
  addEventListener('scroll', e => {
    if (phase && e.target.matches?.('.view')) {
      phase.scrolls++;
      count(phase.scrollKinds, e.target.dataset.kind);
    }
  }, true);
}

export function snapshot(el) {
  const box = el.getBoundingClientRect();
  const first = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    .map(n => n.closest('.note[data-key]')).find(n => n && el.contains(n));
  const count = sel => el.querySelectorAll(sel).length;
  const loaded = sel => [...el.querySelectorAll(sel)].filter(i => i.complete && i.naturalWidth).length;
  return {
    kind: el.dataset.kind, top: el.scrollTop, height: el.scrollHeight, viewport: el.clientHeight,
    width: el.clientWidth, centreKey: first?.dataset.key,
    firstKey: el.querySelector('.list > .note')?.dataset.key, rows: count('.list > .note'),
    tiles: [...document.querySelectorAll('.view')].filter(n => n.getClientRects().length && n.clientHeight).length,
    faces: count('[data-face]'), avatars: loaded('[data-face] img') + count('[data-face] canvas'),
    images: count('.media'), loadedImages: loaded('.media img'), quotes: count('.quote'),
    emoji: [...el.querySelectorAll('img[alt=":fixture:"]')].filter(i => i.naturalWidth > 1).length,
    countedRail: !!el.querySelector('.time-rail:not(.plain):not([hidden])'),
  };
}

// Attribution-only marks link inherited style writes to Blink's native invalidation records.
export function markShiftWrites() {
  const setProperty = CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
    if (name === '--feed-shift' || name === 'translate') performance.mark('feed-shift:' + value);
    return setProperty.call(this, name, value, priority);
  };
}
