import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import {
  createSoundPolicy,
  gainFor,
  soundAllowed,
  timelineSound,
} from '../src/shared/sound-policy.ts';
import { draw, VOICES } from '../src/shared/sound-voices.ts';

describe('sound policy', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('only plays an eligible new timeline arrival', () => {
    const input = {
      live: true,
      own: false,
      muted: false,
      focused: true,
      visible: true,
      enabled: true,
    };
    expect(timelineSound(input)).toBe(true);
    for (const key of Object.keys(input) as (keyof typeof input)[])
      expect(timelineSound({ ...input, [key]: !input[key] })).toBe(false);
  });
  it('is opt-in and respects the specific switch and visibility', () => {
    const on = { ...DEFAULT_SETTINGS, soundOn: true };
    expect(soundAllowed(DEFAULT_SETTINGS, 'bubble', true)).toBe(false);
    expect(soundAllowed(on, 'bubble', true)).toBe(true);
    expect(soundAllowed({ ...on, soundTimeline: false }, 'bubble', true)).toBe(false);
    expect(soundAllowed({ ...on, soundNotify: false }, 'pop', true)).toBe(false);
    expect(soundAllowed({ ...on, soundMine: false }, 'tink', true)).toBe(false);
    expect(soundAllowed(on, 'pop', false)).toBe(false);
    expect([0, 25, 100].map(gainFor)).toEqual([0, 0.25, 1]);
  });
  it('coalesces bursts, prioritizes sends and enforces both cooldowns', () => {
    const play = vi.fn(() => true);
    const policy = createSoundPolicy((_kind, run) => void run(), play, Date.now);
    for (let i = 0; i < 10; i++) policy.offer('bubble');
    policy.offer('pop');
    policy.offer('tink');
    vi.advanceTimersByTime(40);
    expect(play.mock.calls).toEqual([['tink', false]]);
    policy.offer('pop');
    vi.advanceTimersByTime(40);
    expect(play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    policy.offer('pop');
    vi.advanceTimersByTime(40);
    expect(play).toHaveBeenCalledTimes(2);
    policy.offer('pop');
    vi.advanceTimersByTime(1000);
    expect(play).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1100);
    policy.offer('pop', true);
    vi.advanceTimersByTime(40);
    expect(play.mock.calls.at(-1)).toEqual(['pop', true]);
  });
  it('does not play when another page holds the lock', () => {
    const play = vi.fn(() => true);
    const lock = vi.fn();
    const policy = createSoundPolicy(lock, play, Date.now);
    policy.offer('pop');
    vi.advanceTimersByTime(40);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
  });
});

describe('synthesized voices', () => {
  it('matches reference length, peak and silent edges at 44.1 kHz', () => {
    const expected = {
      bubble: [7056, 0.4135],
      pop: [9702, 0.5947],
      tink: [5292, 0.4963],
    } as const;
    for (const kind of ['bubble', 'pop', 'tink'] as const) {
      const samples = draw(VOICES[kind], 44100);
      const [length, peak] = expected[kind];
      expect(samples.length).toBe(length);
      expect(Math.abs(Math.max(...samples.map(Math.abs)) - peak)).toBeLessThan(0.005);
      expect(Math.abs(samples[0] ?? 1)).toBeLessThan(1e-6);
      expect(Math.abs(samples.at(-1) ?? 1)).toBeLessThan(1e-6);
    }
  });
});
