// Bubble and pop are modelled on Kenney Interface Sounds (CC0). All voices are synthesized.
type Part = {
  from: number;
  gain: number;
  decay: number;
  exp?: number;
  lin?: number;
};
type Breath = {
  seed: number;
  seconds: number;
  attack: number;
  gain: number;
  from: number;
  to: number;
  q: number;
};
type Pop = {
  start: number;
  from: number;
  to: number;
  glide: number;
  decay: number;
  gain: number;
  harmonic: number;
};
type SendVoice = { breath: Breath; pops: readonly Pop[] };
type Voice = { seconds: number; amp: number } & ({ parts: readonly Part[] } | SendVoice);

const actBreath = { seconds: 0.026, attack: 0.006, gain: 0.28, from: 2600, to: 4200, q: 1.3 };
export const VOICES = {
  bubble: { seconds: 0.16, amp: 0.4566, parts: [{ from: 735, exp: 3.95, gain: 1, decay: 0.017 }] },
  pop: { seconds: 0.22, amp: 0.636, parts: [{ from: 490, lin: 16600, gain: 1, decay: 0.022 }] },
  // Keep the sent sound's kind so older tabs still share its playback lock.
  tink: {
    seconds: 0.13,
    amp: 0.38,
    breath: {
      seed: 0x5a17,
      seconds: 0.06,
      attack: 0.014,
      gain: 0.45,
      from: 1700,
      to: 3300,
      q: 1.1,
    },
    pops: [
      { start: 0.038, from: 300, to: 640, glide: 0.012, decay: 0.022, gain: 1, harmonic: 0.12 },
    ],
  },
  react: {
    seconds: 0.09,
    amp: 0.3,
    breath: { ...actBreath, seed: 0x5a18 },
    pops: [
      { start: 0.012, from: 560, to: 1120, glide: 0.007, decay: 0.016, gain: 1, harmonic: 0.1 },
    ],
  },
  repost: {
    seconds: 0.15,
    amp: 0.28,
    breath: { ...actBreath, seed: 0x5a19 },
    pops: [
      { start: 0.012, from: 470, to: 760, glide: 0.007, decay: 0.015, gain: 0.9, harmonic: 0.1 },
      { start: 0.066, from: 590, to: 1180, glide: 0.007, decay: 0.018, gain: 1, harmonic: 0.1 },
    ],
  },
} satisfies Record<string, Voice>;
const freq = (p: Part, t: number) =>
  p.exp !== undefined ? p.from * Math.exp(p.exp * t) : p.from + (p.lin ?? 0) * t;

function drawSendVoice(
  out: Float32Array,
  rate: number,
  { amp, breath, pops }: Voice & SendVoice,
): Float32Array {
  const breathLength = Math.round(breath.seconds * rate);
  const breathAttack = Math.round(breath.attack * rate);
  const popPhases = pops.map((pop) => ({ ...pop, offset: Math.round(pop.start * rate), phase: 0 }));
  const popAttack = Math.max(2, Math.round(0.002 * rate));
  const fade = Math.round(0.008 * rate);
  const fadeStart = out.length - fade;
  let seed = breath.seed;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < out.length; i++) {
    let sample = 0;
    if (i < breathLength) {
      // Mulberry32 white noise through two identical RBJ band-pass stages.
      seed = (seed + 0x6d2b79f5) | 0;
      let bits = Math.imul(seed ^ (seed >>> 15), seed | 1);
      bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
      const x = ((bits ^ (bits >>> 14)) >>> 0) / 2147483648 - 1;
      const center = breath.from * (breath.to / breath.from) ** (i / (breathLength - 1));
      const w = (2 * Math.PI * center) / rate;
      const alpha = Math.sin(w) / (2 * breath.q);
      const a0 = 1 + alpha;
      const a1 = -2 * Math.cos(w);
      const a2 = 1 - alpha;
      const y = (alpha * x - alpha * x2 - a1 * y1 - a2 * y2) / a0;
      const z = (alpha * y - alpha * y2 - a1 * z1 - a2 * z2) / a0;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      z2 = z1;
      z1 = z;
      const envelope =
        i < breathAttack
          ? 0.5 - 0.5 * Math.cos((Math.PI * i) / breathAttack)
          : Math.cos((0.5 * Math.PI * (i - breathAttack)) / (breathLength - breathAttack)) ** 2;
      sample = breath.gain * 3.2 * z * envelope;
    }
    for (const pop of popPhases) {
      const j = i - pop.offset;
      if (j < 0) continue;
      const t = j / rate;
      const frequency = pop.to + (pop.from - pop.to) * Math.exp(-t / pop.glide);
      pop.phase += (2 * Math.PI * frequency) / rate;
      const attack = j < popAttack ? 0.5 - 0.5 * Math.cos((Math.PI * j) / (popAttack - 1)) : 1;
      const envelope = Math.exp(-t / pop.decay) * attack;
      sample +=
        pop.gain * envelope * (Math.sin(pop.phase) + pop.harmonic * Math.sin(2 * pop.phase));
    }
    if (i >= fadeStart) sample *= Math.cos((0.5 * Math.PI * (i - fadeStart)) / (fade - 1)) ** 2;
    out[i] = sample * amp;
  }
  return out;
}

export function draw(v: Voice, rate: number): Float32Array {
  const n = Math.round(v.seconds * rate);
  const out = new Float32Array(n);
  if ('breath' in v) return drawSendVoice(out, rate, v);
  for (const p of v.parts) {
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      phase += (2 * Math.PI * freq(p, t)) / rate;
      out[i] = (out[i] ?? 0) + p.gain * Math.sin(phase) * Math.exp(-t / p.decay);
    }
  }
  const attack = Math.round(rate * 0.0015);
  for (let i = 0; i < attack; i++)
    out[i] = (out[i] ?? 0) * (0.5 - 0.5 * Math.cos((Math.PI * i) / (attack - 1)));
  const fade = Math.round(rate * 0.008);
  for (let i = 0; i < fade; i++)
    out[n - fade + i] = (out[n - fade + i] ?? 0) * Math.cos((Math.PI / 2) * (i / (fade - 1))) ** 2;
  for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) * v.amp;
  return out;
}
