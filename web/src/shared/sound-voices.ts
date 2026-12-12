// The interface voices. The owner found the old chirps out of keeping with lava89 and pointed to Misskey for direction
// (owner Posts 231568 and 231601, 2026-12-12): rounder, struck tones with some body. Each voice is an original
// equation in seconds (no recorded audio, nothing sampled), ported unchanged from the crew's candidate generator and
// scaled to its peak in dBFS. The kind names stay: they are the settings' and the cross-page Web Locks' names.
const tau = 2 * Math.PI;

/** Half-cosine ramp over `duration` seconds, flat at both ends. */
const rise = (t: number, duration: number): number =>
  0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, t / duration));
/** Phase in cycles gathered by a pitch offset of `offset` Hz that decays over `decay` seconds. */
const bend = (t: number, offset: number, decay: number): number =>
  -offset * decay * Math.expm1(-t / decay);

/** A hollow body with a short, inharmonic mallet strike. */
function wood(t: number): number {
  const body = tau * (467 * t + bend(t, 57, 0.009));
  return (
    rise(t, 0.0028) * Math.exp(-t / 0.026) * Math.sin(body) +
    rise(t, 0.0013) *
      (0.46 * Math.exp(-t / 0.013) * Math.sin(2.71 * body) +
        0.23 * Math.exp(-t / 0.005) * Math.sin(5.16 * body) +
        0.12 * Math.exp(-t / 0.004) * Math.sin(7.84 * body))
  );
}

/** One scoop: two bends overshoot upward, then relax. */
function curl(t: number): number {
  const phase = tau * (706 * t + bend(t, -989, 0.019) + bend(t, 620, 0.064));
  const color = 0.29 * Math.exp(-t / 0.025) * Math.sin(1.5 * phase);
  return rise(t, 0.006) * Math.exp(-t / 0.041) * Math.sin(phase + color);
}

/** One struck tine at `hz`, silent before it is struck. */
function tine(t: number, hz: number): number {
  if (t < 0) return 0;
  const phase = tau * (hz * t + bend(t, 13, 0.012));
  return (
    rise(t, 0.003) *
    (Math.exp(-t / 0.039) * Math.sin(phase) +
      0.32 * Math.exp(-t / 0.019) * Math.sin(2.04 * phase) +
      0.19 * Math.exp(-t / 0.01) * Math.sin(3.92 * phase))
  );
}

/** Two staggered, falling strikes over a low sympathetic resonance. */
const pair = (t: number): number =>
  0.76 * tine(t, 935) +
  tine(t - 0.087, 623) +
  0.17 * rise(t, 0.017) * Math.exp(-t / 0.071) * Math.sin(tau * 311.5 * t);

/** A soft close doublet beating under two slower upper resonances. */
function glass(t: number): number {
  const base = tau * 784 * t;
  return (
    rise(t, 0.009) * Math.exp(-t / 0.067) * (Math.sin(base) + 0.43 * Math.sin(1.005 * base)) +
    0.81 * rise(t, 0.042) * Math.exp(-t / 0.083) * Math.sin(1.5 * base) +
    0.58 * rise(t, 0.075) * Math.exp(-t / 0.074) * Math.sin(2.5 * base) +
    0.14 * rise(t, 0.004) * Math.exp(-t / 0.023) * Math.sin(4.21 * base)
  );
}

type Voice = {
  readonly seconds: number;
  readonly peak: number;
  readonly wave: (t: number) => number;
};
/**
 * New post is the most frequent, so it is the shortest and lowest: a knock. A notification is a chime. Sent is the
 * scoop that leaves. A reaction is one tine and a repost two, as before one pop and two. Peaks keep the five within
 * about a decibel of one another in energy.
 */
export const VOICES = {
  bubble: { seconds: 0.144, peak: -7, wave: wood },
  pop: { seconds: 0.336, peak: -13.5, wave: glass },
  tink: { seconds: 0.208, peak: -11.5, wave: curl },
  react: { seconds: 0.16, peak: -9, wave: (t: number) => tine(t, 935) },
  repost: { seconds: 0.28, peak: -11.5, wave: pair },
} satisfies Record<string, Voice>;

/** One voice at `rate`, faded out over its last 24 ms and scaled to its peak. */
export function draw(v: Voice, rate: number): Float32Array {
  const n = Math.round(v.seconds * rate);
  const raw = new Float64Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    raw[i] = v.wave(i / rate) * rise((n - 1 - i) / rate, 0.024);
    top = Math.max(top, Math.abs(raw[i] ?? 0));
  }
  const scale = top ? 10 ** (v.peak / 20) / top : 0;
  return Float32Array.from(raw, (sample) => sample * scale);
}
