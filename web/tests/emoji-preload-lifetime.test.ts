import { afterEach, expect, it, vi } from 'vitest';
import { bindEmojiWarm } from '../src/views/emoji-preload.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('does not start delayed emoji warming after the DOM environment is gone', () => {
  vi.useFakeTimers();
  const { env, el, requests } = setup();
  const dispose = bindEmojiWarm(env, el);
  try {
    vi.stubGlobal('document', undefined);
    expect(() => vi.advanceTimersByTime(160)).not.toThrow();
    expect(requests).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
    dispose();
    el.remove();
    env.layer.remove();
  }
});

it('cancels delayed emoji warming on disposal', () => {
  vi.useFakeTimers();
  const { env, el, requests } = setup();
  const dispose = bindEmojiWarm(env, el);
  dispose();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(160);
  expect(requests).toHaveLength(0);
  el.remove();
  env.layer.remove();
});
