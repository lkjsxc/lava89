// A filter's `limit` bounds the events this device already holds before EOSE, never what arrives after it.
import { expect, it } from 'vitest';
import type { AppletEvent, Row, SubState } from '../src/engine/protocol.ts';
import type { Envelope } from '../src/napplets/napplet-inner.ts';
import { createNappletRelay } from '../src/napplets/napplet-relay.ts';

const event = (at: number, kind = 1, tags: string[][] = []): AppletEvent => ({
  id: String(at).padStart(64, '0'),
  pubkey: 'a'.repeat(64),
  created_at: at,
  kind,
  tags,
  content: '',
  sig: '',
});
type Handlers = { rows(rows: readonly Row[]): void; state(s: SubState): void };
const settle = () => new Promise((r) => setTimeout(r, 0));

function relay() {
  let handlers: Handlers | undefined;
  const queries: { applet?: { finite?: boolean } }[] = [];
  const env = {
    visible: { get: () => true },
    engine: {
      me: () => '',
      open: (query: { applet?: { finite?: boolean } }, h: Handlers) => {
        queries.push(query);
        handlers = h;
        return { visible() {}, window() {}, close() {} };
      },
    },
  };
  const sent: Envelope[] = [];
  const r = createNappletRelay(
    env as never,
    document.createElement('div'),
    'Clock',
    '',
    new AbortController().signal,
  );
  return {
    queries,
    sent,
    ask: (message: object) => void r.receive(message as Envelope, (m) => sent.push(m)),
    async show(events: AppletEvent[], done = false) {
      handlers?.rows(
        events.map((e) => ({ kind: 'applet-event', key: e.id, event: e })) as unknown as Row[],
      );
      if (done) handlers?.state({ phase: 'done', relaysAsked: 1, relaysAnswered: 1 } as SubState);
      await settle();
    },
    at: () =>
      sent.map((m) =>
        m.type === 'relay.event'
          ? (m.result as { event: AppletEvent }).event.created_at
          : m.type.replace('relay.', ''),
      ),
  };
}

it('sends each filter its newest limit, then everything new', async () => {
  const x = relay();
  const filters = [
    { kinds: [1], limit: 2 },
    { kinds: [7], '#e': ['x'], limit: 1 },
  ];
  x.ask({ type: 'relay.subscribe', subId: 's', filters });
  const held = [
    event(9),
    event(8, 7, [['e', 'y']]),
    event(7, 7, [['e', 'x']]),
    event(6),
    event(5),
    event(4, 7, [['e', 'x']]),
  ];
  await x.show(held);
  expect(x.at()).toEqual([9, 7, 6]);
  await x.show(held, true);
  expect(x.at()).toEqual([9, 7, 6, 'eose']);
  await x.show([event(11), event(10), ...held]);
  expect(x.at()).toEqual([9, 7, 6, 'eose', 11, 10]);
});

it('sends every held event to a filter without a limit', async () => {
  const x = relay();
  x.ask({ type: 'relay.subscribe', subId: 's', filters: [{ kinds: [1], since: 5 }] });
  await x.show([event(9), event(6), event(5)], true);
  expect(x.at()).toEqual([9, 6, 5, 'eose']);
});

it('asks the engine for one bounded page in a query, not in a subscription', async () => {
  const x = relay();
  x.ask({ type: 'relay.query', id: 'q', filters: [{ kinds: [1], limit: 1 }] });
  x.ask({ type: 'relay.subscribe', subId: 's', filters: [{ kinds: [1], limit: 1 }] });
  expect(x.queries.map((q) => q.applet?.finite)).toEqual([true, false]);
});
