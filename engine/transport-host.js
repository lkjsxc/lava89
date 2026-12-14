import { electWhileRunnable } from './transport-lifecycle.js';

// Each reattach gets a fresh port. Only an unanswered reattach can elect a
// successor. The election is serialized across tabs of the same asset graph.
export function sharedHost(namespace, receive, lost, workerUrl) {
  const key = namespace + ':generation';
  const read = () => {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  };
  let name = read(), current, timer, closed = false, failures = 0;
  const connect = (generation, retry) => {
    clearTimeout(timer);
    const previous = current;
    previous?.port.postMessage({ t: 'detach' });
    previous?.port.close();
    name = generation;
    const owner = current = new SharedWorker(workerUrl,
      { type: 'module', name: generation ? namespace + ':' + generation : namespace });
    let answered = false;
    const live = () => !closed && owner === current;
    const rejected = () => {
      if (!live()) return;
      clearTimeout(timer);
      owner.port.close();
      current = undefined;
      lost();
      if (++failures === 1) connect(read(), true);
      else timer = setTimeout(() => {
        if (!closed && !current) connect(read(), true);
      }, Math.min(8_000, 500 * failures) + Math.random() * 500);
    };
    owner.port.onmessage = ({ data }) => {
      if (!live()) return;
      clearTimeout(timer);
      answered = true;
      if (data.t === 'reconnect') return rejected();
      if (data.t === 'ready') failures = 0;
      receive(data);
    };
    owner.port.start();
    owner.onerror = rejected;
    if (previous) lost();
    if (!retry) return;
    timer = setTimeout(() => {
      if (!live() || !navigator.locks || failures >= 2) return;
      navigator.locks.request(key, { mode: 'exclusive' }, () => {
        if (!live() || answered) return;
        let next = read();
        if (next === name) {
          next = crypto.randomUUID();
          // Without shared authority keep the route unavailable. Queued
          // actions have an independent, explicit admission deadline.
          try { localStorage.setItem(key, next); } catch { return; }
          if (globalThis.BroadcastChannel) {
            const retire = new BroadcastChannel(owner.name ?? (name ? namespace + ':' + name : namespace));
            retire.postMessage({ retire: true });
            retire.close();
          }
        }
        failures++;
        connect(next, false);
      }).catch(() => {});
    }, 5_000);
  };
  const sync = () => {
    const next = read();
    if (!closed && next && next !== name) connect(next, false);
  };
  addEventListener('storage', sync);
  document.addEventListener('resume', sync);
  connect(name, false);
  return {
    direct: () => true,
    send(msg, transfer) {
      if (!current) return false;
      current.port.postMessage(msg, transfer);
      return true;
    },
    replace: () => connect(read(), true),
    rejoin: sync,
    close() {
      closed = true;
      clearTimeout(timer);
      current?.port.close();
      removeEventListener('storage', sync);
      document.removeEventListener('resume', sync);
    },
  };
}

export function brokerHost(namespace, receive, lost, workerUrl) {
  if (!navigator.locks || !globalThis.BroadcastChannel) throw new Error('Web Locks and BroadcastChannel required');
  const channel = new BroadcastChannel(namespace), client = crypto.randomUUID();
  const peers = new Map(); // One local port plus at most 31 followers.
  const privateMessage = msg => msg?.t?.startsWith('follow-care.');
  let worker, epoch, join, replace, timer, closed = false, failures = 0;
  const greet = (force = false) => {
    if (closed || worker || (!force && join)) return;
    clearTimeout(timer);
    join ??= crypto.randomUUID();
    channel.postMessage({ hello: true, from: client, join, replace });
    timer = setTimeout(() => greet(true), 750 + Math.random() * 500);
  };
  const drop = id => {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    peer.port.postMessage({ t: 'detach' });
    peer.port.close();
  };
  const reject = (to, join) => channel.postMessage({ to, join, rejected: true });
  const attach = (id, request, replacing) => {
    if (replacing && replacing === peers.get(id)?.epoch) drop(id);
    const welcome = peer => channel.postMessage({ to: id, welcome: true, join: peer.join,
      epoch: peer.epoch, ready: peer.ready });
    const previous = peers.get(id);
    if (previous) {
      previous.join = request;
      if (previous.ready) welcome(previous);
      return;
    }
    if (peers.size >= 32) return reject(id, request);
    const pair = new MessageChannel(), owner = worker;
    const peer = { port: pair.port1, join: request, epoch: crypto.randomUUID() };
    peers.set(id, peer);
    pair.port1.onmessage = ({data}) => {
      if (closed || worker !== owner || peers.get(id) !== peer) return;
      if (id === client) return receive(data);
      if (privateMessage(data)) return;
      if (data.t === 'signer.auth') {
        peer.port.postMessage({ t: 'signer.auth.cancel', id: data.id, reason: 'unsupported' });
        return;
      }
      if (!peer.ready) {
        if (data.t === 'ready') {
          peer.ready = data;
          welcome(peer);
          if (peer.snapshot) {
            channel.postMessage({ to: id, epoch: peer.epoch, msg: peer.snapshot });
            peer.snapshot = undefined;
          }
        } else if (data.t === 'action.window' && data.phase === 'snapshot') {
          peer.snapshot = data; // One pre-ready hold, released or discarded with the peer.
        } else if (data.t === 'reconnect' || data.t === 'engine.stopped') {
          drop(id);
          reject(id, peer.join);
        }
        return;
      }
      if (data.t === 'ready') peer.ready = data;
      channel.postMessage({ to: id, epoch: peer.epoch, msg: data });
      if (data.t === 'reconnect') drop(id);
    };
    owner.postMessage({ t: 'connect' }, [pair.port2]);
  };
  channel.onmessage = ({data}) => {
    if (closed || privateMessage(data.msg)) return;
    if (worker) {
      if (data.hello && data.from !== client && typeof data.from === 'string' && data.from.length <= 128 &&
          typeof data.join === 'string' && data.join.length <= 128) attach(data.from, data.join, data.replace);
      const peer = peers.get(data.from);
      if (data.from !== client && data.msg && peer?.ready && data.epoch === peer.epoch) {
        if (data.msg.t === 'detach') drop(data.from);
        else peer.port.postMessage(data.msg);
      }
      return;
    }
    if (data.leader) {
      if (epoch) { epoch = undefined; lost(); }
      join = undefined;
      greet(true);
    }
    if (data.to !== client) return;
    if (join && data.join === join) {
      if (data.rejected) {
        join = undefined;
        clearTimeout(timer);
        if (epoch) { epoch = undefined; lost(); }
        timer = setTimeout(() => greet(), Math.min(8_000, 250 * ++failures) + Math.random() * 500);
      } else if (data.welcome && typeof data.epoch === 'string') {
        clearTimeout(timer);
        join = undefined;
        failures = 0;
        if (epoch !== data.epoch) {
          if (epoch) lost();
          epoch = data.epoch;
          replace = undefined;
          if (data.ready) receive(data.ready);
        }
      }
    }
    if (epoch && data.epoch === epoch && data.msg) receive(data.msg);
  };
  const retire = () => {
    clearTimeout(timer);
    worker?.terminate();
    worker = epoch = join = replace = undefined;
    for (const peer of peers.values()) peer.port.close();
    peers.clear();
    if (!closed) lost();
  };
  const start = () => {
    if (worker || epoch) retire();
    else { clearTimeout(timer); join = undefined; }
    epoch = crypto.randomUUID();
    worker = new Worker(workerUrl, { type: 'module' });
    const owner = worker;
    owner.onerror = () => {
      if (worker === owner && !closed) receive({ t: 'engine.stopped', reason: 'Worker failed' });
    };
    attach(client);
    channel.postMessage({ leader: true, epoch });
  };
  const release = electWhileRunnable(namespace, start, retire);
  greet();
  return {
    direct: () => !!worker,
    send(msg, transfer) {
      if (worker && peers.has(client)) peers.get(client).port.postMessage(msg, transfer);
      else if (epoch && !privateMessage(msg))
        channel.postMessage({ from: client, epoch, msg: transfer.length ? structuredClone(msg, {transfer}) : msg });
      else return false;
      return true;
    },
    replace(restart) {
      if (worker && restart) return start();
      if (worker) { drop(client); attach(client); }
      else { replace = epoch; epoch = join = undefined; greet(true); }
      lost();
    },
    rejoin: () => greet(),
    close() { closed = true; clearTimeout(timer); release(); channel.close(); },
  };
}
