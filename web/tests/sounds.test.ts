import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
      tink: [5733, 0.3854],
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

  it('matches the shupo reference samples at 44.1 kHz', ({ skip }) => {
    const dir = process.env.LAVA89_SHUPO_EVIDENCE;
    const file = dir && join(dir, 'shupo-synth.wav');
    if (!file || !existsSync(file)) {
      skip('shupo-synth.wav absent. Set LAVA89_SHUPO_EVIDENCE to the reference directory.');
      return;
    }
    const wav = readFileSync(file);
    const samples = draw(VOICES.tink, 44100);
    expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(samples.length * 2);
    expect(wav.length).toBe(44 + samples.length * 2);
    const reference = samples.map((_, i) => wav.readInt16LE(44 + i * 2) / 32767);
    const mean = (x: Float32Array) => x.reduce((sum, sample) => sum + sample, 0) / x.length;
    const actualMean = mean(samples);
    const referenceMean = mean(reference);
    let covariance = 0;
    let actualVariance = 0;
    let referenceVariance = 0;
    for (const [i, sample] of samples.entries()) {
      const actual = sample - actualMean;
      const expected = reference[i]! - referenceMean;
      covariance += actual * expected;
      actualVariance += actual ** 2;
      referenceVariance += expected ** 2;
    }
    const correlation = covariance / Math.sqrt(actualVariance * referenceVariance);
    expect(correlation).toBeGreaterThan(0.999);
    console.log(`shupo reference correlation ${correlation.toFixed(9)}`);
  });
});
