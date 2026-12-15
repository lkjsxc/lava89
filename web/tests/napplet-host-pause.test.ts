import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Envelope } from '../src/napplets/napplet-inner.ts';

// Storage answers are released by the test; everything else the host composes is inert here.
const asks: { message: Envelope; signal: AbortSignal; answer: (r: object) => void }[] = [];
vi.mock('../src/napplets/napplet-storage-host.ts', () => ({
  createNappletStorageHost:
    () =>
    (message: Envelope, signal: AbortSignal): Promise<object> =>
      new Promise((resolve) =>
        asks.push({
          message,
          signal,
          answer: (r) => resolve({ type: `${message.type}.result`, id: message.id, ...r }),
        }),
      ),
}));
vi.mock('../src/napplets/napplet-relay.ts', () => ({
  createNappletRelay: () => ({ receive: async () => {}, release() {}, setPaused() {} }),
}));
vi.mock('../src/napplets/napplet-identity.ts', () => ({
  createNappletIdentity: () => () => new Promise(() => {}),
}));
vi.mock('../src/napplets/napplet-intent.ts', () => ({ createNappletIntent: () => async () => {} }));
vi.mock('../src/napplets/napplet-theme.ts', () => ({
  createNappletTheme: () => ({ get: () => ({}), bind() {} }),
}));
const { createNappletHost } = await import('../src/napplets/napplet-host.ts');

function host() {
  let me = 'alice';
  const listeners = new Set<() => void>();
  const env = {
    instance: 'tab-1',
    visible: { get: () => true },
    engine: {
      me: () => me,
      accounts: { subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)) },
    },
  };
  const manifest = { author: 'a'.repeat(64) };
  const h = createNappletHost(
    env as never,
    document.createElement('div'),
    manifest as never,
    'Clock',
  );
  const sent: Envelope[] = [];
  h.connect((m) => sent.push(m));
  const switchTo = (next: string) => {
    me = next;
    for (const f of listeners) f();
  };
  return { h, sent, switchTo };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const set = { type: 'storage.set', key: 'section', value: 'a', scope: 'instance' };

describe('napplet host pause', () => {
  beforeEach(() => {
    asks.length = 0;
  });

  it('keeps an admitted storage write across a pause and answers it on resume', async () => {
    const { h, sent } = host();
    h.receive({ ...set, id: 's1' }, (m) => sent.push(m));
    await settle();
    h.setPaused(true);
    expect(asks[0]?.signal.aborted).toBe(false);
    asks[0]?.answer({});
    await settle();
    expect(sent).toEqual([]);
    h.setPaused(false);
    expect(sent).toEqual([{ type: 'storage.set.result', id: 's1' }]);
  });

  it('still refuses other asks and storage asks that arrive while paused', async () => {
    const { h, sent } = host();
    h.receive({ type: 'identity.getPublicKey', id: 'i1' }, (m) => sent.push(m));
    await settle();
    h.setPaused(true);
    h.receive({ ...set, id: 's2' }, (m) => sent.push(m));
    await settle();
    expect(asks).toEqual([]);
    h.setPaused(false);
    expect(sent).toEqual([
      { type: 'identity.getPublicKey.result', id: 'i1', error: 'paused' },
      { type: 'storage.set.result', id: 's2', error: 'paused' },
    ]);
  });

  it('turns an answer held across an account switch into a refusal', async () => {
    const { h, sent, switchTo } = host();
    h.receive({ ...set, id: 's3' }, (m) => sent.push(m));
    await settle();
    h.setPaused(true);
    asks[0]?.answer({});
    await settle();
    switchTo('bob');
    h.setPaused(false);
    expect(sent).toEqual([{ type: 'storage.set.result', id: 's3', error: 'paused' }]);
  });

  it('aborts a held write on close and never answers it', async () => {
    const { h, sent } = host();
    h.receive({ ...set, id: 's4' }, (m) => sent.push(m));
    await settle();
    h.setPaused(true);
    h.close();
    expect(asks[0]?.signal.aborted).toBe(true);
    asks[0]?.answer({});
    await settle();
    h.setPaused(false);
    expect(sent).toEqual([]);
  });
});
