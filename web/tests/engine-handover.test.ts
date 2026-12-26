import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNoteOutbox } from '../src/engine/client-note-outbox.ts';
import type { FromEngine, NoteOutboxStatus, ToEngine } from '../src/engine/protocol.ts';
import { createTransport, savedRelays } from '../src/engine/startup.ts';

// The shipped page transport over made-up Worker ports. A closed port loses what it is sent, as in a browser.
type Port = {
  sent: ToEngine[];
  onmessage: (event: { data: FromEngine }) => void;
  start(): void;
  close(): void;
  postMessage(message: ToEngine): void;
};
const ports: Port[] = [];
class SharedWorkerStub {
  port: Port;
  constructor() {
    let open = true;
    const sent: ToEngine[] = [];
    this.port = {
      sent,
      onmessage: () => {},
      start() {},
      close: () => (open = false),
      postMessage: (message) => void (open && sent.push(message)),
    };
    ports.push(this.port);
  }
}
const say = (port: Port | undefined, message: object): void =>
  port?.onmessage({ data: message as FromEngine });
const page = async () => {
  vi.stubGlobal('SharedWorker', SharedWorkerStub);
  vi.stubGlobal('__REAL_ENGINE__', true);
  return createTransport(
    pathToFileURL(resolve(import.meta.dirname, '../../engine/transport.js')).href,
  );
};

afterEach(() => {
  ports.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('engine handover', () => {
  it('replays the relay list another tab saved, not the one this tab opened with', async () => {
    const transport = await page();
    transport.listen(() => {});
    say(ports[0], { t: 'ready', engine: 'test', version: 40 });
    // A signed-out reader keeps one relay in another tab: that tab saves the list for this device.
    const kept = savedRelays('', [{ url: 'wss://kept.test/', read: true, write: true }]);
    localStorage.setItem('lkjstr:relays:', JSON.stringify(kept));
    say(ports[0], { t: 'reconnect' });
    say(ports[1], { t: 'ready', engine: 'test', version: 40 });
    const replayed = ports[1]?.sent.filter((message) => message.t === 'relays').at(-1);
    expect(replayed).toMatchObject({ usesDefaults: false, relays: kept });
    transport.close();
  });

  it('discards a retrying post dropped while the engine was being replaced', async () => {
    const transport = await page();
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const outbox = createNoteOutbox(transport);
    transport.listen((message) => void outbox.receive(message));
    const [account, key] = ['a'.repeat(64), '01234567-89ab-cdef-0123-456789abcdef'];
    const status = (phase: NoteOutboxStatus['phase']) => ({
      t: 'note.outbox',
      account,
      keys: [key],
      statuses: [{ account, key, id: 'b'.repeat(64), phase, attempts: 1, delivery: [] }],
    });
    const seen: (string | undefined)[] = [];
    outbox.watch(account, key, (state) => seen.push(state?.phase));
    say(ports[0], { t: 'ready', engine: 'test', version: 40 });
    say(ports[0], status('retrying'));
    say(ports[0], { t: 'engine.stopped', reason: 'made-up trap' });
    ports[0]?.close(); // shared.js closes itself; the page starts a new Worker 100 ms later.
    outbox.discard(account, key);
    vi.advanceTimersByTime(100);
    say(ports[1], { t: 'ready', engine: 'test', version: 40 });
    say(ports[1], status('retrying')); // Restored from the database, still being sent.
    const discards = () => ports[1]?.sent.filter((message) => message.t === 'note.discard');
    expect(discards()).toEqual([{ t: 'note.discard', account, key }]);
    say(ports[1], status('discarded'));
    expect(discards()).toHaveLength(1);
    expect(seen.at(-1)).toBe('discarded');
    // A later send of the same draft is a new watch and is left alone.
    outbox.watch(account, key, () => {});
    say(ports[1], status('retrying'));
    expect(discards()).toHaveLength(1);
    outbox.dispose();
    transport.close();
  });
});
