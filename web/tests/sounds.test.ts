import { createHash } from 'node:crypto';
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
    expect(soundAllowed({ ...on, soundMine: false }, 'react', true)).toBe(false);
    expect(soundAllowed({ ...on, soundMine: false }, 'repost', true)).toBe(false);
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
  it('paces each accepted reaction and repost after another sound', () => {
    const played: [string, number][] = [];
    const start = Date.now();
    const lock = vi.fn((_kind, run) => void run());
    const policy = createSoundPolicy(
      lock,
      (kind) => {
        played.push([kind, Date.now() - start]);
        return true;
      },
      Date.now,
    );
    policy.offer('tink');
    vi.advanceTimersByTime(40);
    policy.offer('react');
    policy.offer('react');
    policy.offer('repost');
    vi.advanceTimersByTime(800);
    expect(played).toEqual([
      ['tink', 35],
      ['react', 285],
      ['react', 535],
      ['repost', 785],
    ]);
    expect(lock).toHaveBeenCalledTimes(1);

    policy.offer('react');
    policy.clear();
    vi.advanceTimersByTime(500);
    expect(played).toHaveLength(4);
  });
});

describe('synthesized voices', () => {
  // The approved sounds (owner Posts 231568 and 231601): bubble, tink, repost and pop are the crew's candidate WAVs
  // 01-wood, 02-curl, 03-pair and 04-glass, reproduced within one 16-bit step at 48 kHz; react is one tine of pair.
  it('matches reference length, peak and silent edges at 44.1 kHz', () => {
    const expected = {
      bubble: [6350, 0.4467],
      pop: [14818, 0.2113],
      tink: [9173, 0.2661],
      react: [7056, 0.3548],
      repost: [12348, 0.2661],
    } as const;
    for (const kind of ['bubble', 'pop', 'tink', 'react', 'repost'] as const) {
      const samples = draw(VOICES[kind], 44100);
      const [length, peak] = expected[kind];
      expect(samples.length).toBe(length);
      expect(Math.abs(Math.max(...samples.map(Math.abs)) - peak)).toBeLessThan(0.0005);
      expect(Math.abs(samples[0] ?? 1)).toBeLessThan(1e-6);
      expect(Math.abs(samples.at(-1) ?? 1)).toBeLessThan(1e-6);
    }
  });

  it.each([
    ['bubble', '03b15434c998e6e5b913f7473e845346dd7a3c508b4b573d90c6c38072d57b32'],
    ['pop', 'aecfdca852ab5602702c68b01de77fa9d59e239cc840c40893eba69c18960a69'],
    ['tink', 'd95b1a5831e7bdaab5c6918ce42b9ccd86a2391748f81a1a080816aee49664f7'],
    ['react', '340ca7a8b0ecf3acaad940ac7044024f2593b41028bdf714f5b64a3203efa497'],
    ['repost', '8dff7bcac8ab552cd0aae4e803022a1e519dce2a514530c967352bd026a40dfc'],
  ] as const)('matches every %s reference PCM sample at 48 kHz', (kind, sha256) => {
    const samples = draw(VOICES[kind], 48000);
    const pcm = Buffer.alloc(samples.length * 2);
    samples.forEach((sample, i) => pcm.writeInt16LE(Math.trunc(sample * 32767), i * 2));
    expect(createHash('sha256').update(pcm).digest('hex')).toBe(sha256);
  });
});
