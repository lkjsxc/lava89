import { afterEach, expect, it, vi } from 'vitest';
import type { SubHandlers } from '../src/engine/client-api.ts';
import type { AppletEvent, Query } from '../src/engine/protocol.ts';
import { createSignal } from '../src/shared/signal.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { eventJsonText, jsonLines, mountEventJson } from '../src/views/event-json.ts';
import type { ViewEnv } from '../src/views/view-def.ts';
import { actor, setup } from './acts-fixture.ts';

const id = '1'.repeat(64);
const event: AppletEvent = {
  id,
  pubkey: actor.pubkey,
  created_at: 123,
  kind: 1,
  tags: [
    ['e', '2'.repeat(64)],
    ['x', '  "x":'],
  ],
  content: '<html>\n  "not a key": 😀',
  sig: '3'.repeat(128),
};
afterEach(() => localStorage.clear());

it('preserves all signed fields and highlights only keys', () => {
  const text = eventJsonText(event);
  expect(JSON.parse(text)).toEqual(event);
  expect(
    jsonLines(text)
      .map((part) => (typeof part === 'string' ? part : part.key))
      .join(''),
  ).toBe(text);
  expect(jsonLines(text).filter((part) => typeof part !== 'string')).toHaveLength(7);
});

it('opens only the exact public projection; clears it on hide and account switch', () => {
  const { env } = setup();
  const el = document.createElement('div');
  const visible = createSignal(true);
  const accounts = createSignal({ accounts: [], active: actor.pubkey });
  const close = vi.fn();
  const calls: { query: Query; handler: SubHandlers }[] = [];
  const engine = {
    ...env.engine,
    accounts,
    me: () => accounts.get().active,
    open(query: Query, handler: SubHandlers) {
      calls.push({ query, handler });
      return { window: vi.fn(), close };
    },
  };
  const setTitle = vi.fn();
  const view = {
    ...env,
    instance: 'event-json-test',
    visible,
    engine,
    setTitle,
  } as unknown as ViewEnv;
  saveViewState(view.instance, { id });
  const stop = mountEventJson(el, view);
  expect(setTitle).toHaveBeenCalledWith('JSON 111111');
  const first = calls[0]!;
  expect(first.query).toEqual({
    source: 'custom',
    account: actor.pubkey,
    applet: { filter: { ids: [id], limit: 1 }, events: true },
  });
  first.handler.rows([{ kind: 'applet-event', key: id }], true, true);
  expect(el.querySelector('pre')).toBeNull();
  first.handler.rows([{ kind: 'applet-event', key: id, event }], true, true);
  expect(el.querySelector('pre')?.textContent).toBe(eventJsonText(event));
  const lines = el.querySelectorAll('.event-json-line');
  expect(lines).toHaveLength(eventJsonText(event).split('\n').length);
  expect((lines[1] as HTMLElement).style.paddingLeft).toBe('2ch');
  expect((lines[1] as HTMLElement).style.textIndent).toBe('-2ch');
  accounts.set({ accounts: [], active: '4'.repeat(64) });
  expect(close).toHaveBeenCalledTimes(1);
  expect(el.querySelector('pre')).toBeNull();
  first.handler.rows([{ kind: 'applet-event', key: id, event }], true, true);
  expect(el.querySelector('pre')).toBeNull();
  expect(calls[1]!.query.account).toBe('4'.repeat(64));
  visible.set(false);
  expect(close).toHaveBeenCalledTimes(2);
  stop();
});
