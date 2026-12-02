import { afterEach, expect, it, vi } from 'vitest';
import { actLog } from '../src/engine/mock/act-targets.ts';
import { actControls } from '../src/views/act-controls.ts';
import { UNDO_MS } from '../src/views/held.ts';
import { actor, setup, targetAct } from './acts-fixture.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  actLog.length = 0;
});

function signedIn() {
  const { env } = setup();
  const sent: unknown[] = [];
  Object.assign(env.engine, {
    me: () => actor.pubkey,
    accounts: {
      get: () => ({ active: actor.pubkey, accounts: [{ author: actor, signer: 'local' }] }),
      subscribe: () => () => {},
    },
    act: vi.fn(async (a: unknown) => (sent.push(a), { ok: true })),
  });
  return { env, sent };
}

it('is disabled, never aimed at a note, for an act without an exact id', () => {
  const { env, sent } = signedIn();
  const legacy = { ...targetAct(), id: '' };
  const el = actControls(legacy, env);
  document.body.append(el);
  for (const b of el.querySelectorAll<HTMLElement>('button')) {
    expect(b.getAttribute('aria-disabled')).toBe('true');
    b.click();
  }
  expect(sent).toEqual([]);
});

it('publishes with the act id after the undo time, and Undo means it was never sent', async () => {
  vi.useFakeTimers();
  const { env, sent } = signedIn();
  const act = targetAct('repost');
  const el = actControls(act, env);
  document.body.append(el);
  el.querySelector<HTMLElement>('.actx-repost')!.click();
  expect(el.querySelector('.actx-repost')!.getAttribute('aria-pressed')).toBe('true');
  expect(el.querySelector('.actx-repost')!.textContent).toBe('1');
  await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
  expect(sent).toEqual([{ a: 'publish', as: actor.pubkey, what: { k: 'repost', id: act.id } }]);
  el.querySelector<HTMLElement>('.actx-react')!.click();
  el.querySelector<HTMLElement>('.actx-react')!.click();
  expect(el.querySelector('.actx-react')!.getAttribute('aria-pressed')).toBe('false');
  await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
  expect(sent).toHaveLength(1);
});
