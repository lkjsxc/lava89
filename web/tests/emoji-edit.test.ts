import { afterEach, expect, it, vi } from 'vitest';
import type { ActWatch } from '../src/engine/client.ts';
import type { Delivery, EmojiChange } from '../src/engine/protocol.ts';
import { editEmoji, emojiEditState, emojiStatus } from '../src/views/emoji-edit.ts';
import { setup } from './wishes-support.ts';

const change: EmojiChange = {
  type: 'emoji',
  code: 'cat',
  url: 'https://pictures.test/cat.png',
};
const accepted: readonly Delivery[] = [{ url: 'wss://one.test', state: 'ok' }];

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function fixture() {
  const f = setup();
  Object.assign(f.engine, { me: () => f.engine.accounts.get().active ?? '' });
  const act = vi.spyOn(f.engine, 'act');
  const state = emojiEditState(f.engine).status;
  const retry = async (): Promise<void> => {
    expect(state.get().retry).toBeTypeOf('function');
    state.get().retry?.();
    await Promise.resolve();
  };
  return { ...f, act, state, retry };
}

it('merges again after retry discovers that another device replaced the signed list', async () => {
  const f = fixture();
  f.act
    .mockImplementationOnce(async (_action, watch) => {
      watch?.signed?.('old-list');
      return {
        t: 'result',
        req: 'first',
        ok: false,
        id: 'old-list',
        error: { code: 'relay-unreachable' },
      };
    })
    .mockResolvedValueOnce({
      t: 'result',
      req: 'stale',
      ok: false,
      error: { code: 'stale-list' },
    })
    .mockResolvedValueOnce({
      t: 'result',
      req: 'fresh',
      ok: true,
      id: 'new-list',
      delivery: accepted,
    });
  expect(await editEmoji(f.env, change, false)).toBe(false);
  await f.retry();
  expect(f.act.mock.calls[1]?.[0]).toEqual({
    a: 'emoji.retry',
    as: f.engine.me(),
    id: 'old-list',
  });
  expect(f.state.get().error?.code).toBe('stale-list');
  await f.retry();
  expect(f.act.mock.calls[2]?.[0]).toEqual({
    a: 'emoji.edit',
    as: f.engine.me(),
    change,
    on: false,
  });
  expect(f.state.get()).toMatchObject({ phase: 'saved', n: 1 });
});

it('notifies removal success once when Retry is accepted, including later relay replies', async () => {
  const f = fixture();
  const saved = vi.fn();
  let delivery: ActWatch['delivery'];
  f.act
    .mockResolvedValueOnce({
      t: 'result',
      req: 'first',
      ok: false,
      id: 'signed-list',
      error: { code: 'relay-unreachable' },
    })
    .mockImplementationOnce(async (_action, watch) => {
      delivery = watch?.delivery;
      delivery?.(accepted);
      return { t: 'result', req: 'retry', ok: true, id: 'signed-list', delivery: accepted };
    });
  expect(await editEmoji(f.env, change, false, saved)).toBe(false);
  expect(saved).not.toHaveBeenCalled();
  await f.retry();
  expect(saved).toHaveBeenCalledTimes(1);
  delivery?.([
    ...accepted,
    { url: 'wss://two.test', state: 'ok' },
    { url: 'wss://refused.test', state: 'failed' },
  ]);
  expect(f.state.get()).toMatchObject({ phase: 'saved', n: 2 });
  expect(saved).toHaveBeenCalledTimes(1);
});

it('requires an accepting relay before reporting saved and counts only accepted replies', async () => {
  const f = fixture();
  const saved = vi.fn();
  const waiting: readonly Delivery[] = [
    { url: 'wss://waiting.test', state: 'pending' },
    { url: 'wss://refused.test', state: 'failed' },
  ];
  let delivery: ActWatch['delivery'];
  f.act.mockImplementation(async (_action, watch) => {
    watch?.signed?.('signed-list');
    expect(f.state.get().phase).toBe('sending');
    delivery = watch?.delivery;
    delivery?.(waiting);
    return { t: 'result', req: 'first', ok: true, id: 'signed-list', delivery: waiting };
  });
  expect(await editEmoji(f.env, change, true, saved)).toBe(false);
  expect(f.state.get()).toMatchObject({ phase: 'failed', n: 0 });
  expect(saved).not.toHaveBeenCalled();
  delivery?.([...waiting, ...accepted]);
  expect(f.state.get()).toMatchObject({ phase: 'saved', n: 1 });
  expect(saved).toHaveBeenCalledTimes(1);
});

it('never redirects an earlier account Retry into the newly selected account', async () => {
  const f = fixture();
  f.act.mockResolvedValue({
    t: 'result',
    req: 'first',
    ok: false,
    id: 'signed-list',
    error: { code: 'relay-unreachable' },
  });
  expect(await editEmoji(f.env, change, true)).toBe(false);
  const before = f.engine.accounts.get();
  f.engine.accounts.set({ ...before, active: 'b'.repeat(64) });
  await f.retry();
  expect(f.act).toHaveBeenCalledTimes(1);
  expect(f.state.get().account).toBe(before.active);
});

it.each(['emoji-duplicate', 'invalid-emoji', 'invalid-emoji-set', 'too-large'] as const)(
  'does not offer Retry for the local %s refusal',
  async (code) => {
    const f = fixture();
    f.act.mockResolvedValue({ t: 'result', req: 'refused', ok: false, error: { code } });
    const status = emojiStatus(f.env);
    expect(await editEmoji(f.env, change, true)).toBe(false);
    expect(f.state.get()).toMatchObject({ phase: 'failed', error: { code } });
    expect(f.state.get().retry).toBeUndefined();
    expect(status.el.querySelector('button')).toBeNull();
    status.dispose();
  },
);
