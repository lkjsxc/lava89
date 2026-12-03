// Short pops drawn in code, modelled on Kenney Interface Sounds (CC0): no audio files are shipped.
type Part = {
  from: number;
  gain: number;
  decay: number;
  exp?: number;
  lin?: number;
  to?: number;
  tau?: number;
};
type Voice = { seconds: number; amp: number; parts: readonly Part[] };
export const VOICES = {
  bubble: { seconds: 0.16, amp: 0.4566, parts: [{ from: 735, exp: 3.95, gain: 1, decay: 0.017 }] },
  pop: { seconds: 0.22, amp: 0.636, parts: [{ from: 490, lin: 16600, gain: 1, decay: 0.022 }] },
  tink: {
    seconds: 0.12,
    amp: 0.3813,
    parts: [
      { from: 1600, to: 1440, tau: 0.004, gain: 1, decay: 0.009 },
      { from: 2700, to: 2448, tau: 0.004, gain: 0.6, decay: 0.013 },
    ],
  },
} satisfies Record<string, Voice>;
const freq = (p: Part, t: number) =>
  p.exp !== undefined
    ? p.from * Math.exp(p.exp * t)
    : p.lin !== undefined
      ? p.from + p.lin * t
      : (p.to ?? p.from) + (p.from - (p.to ?? p.from)) * Math.exp(-t / (p.tau ?? 1));
export function draw(v: Voice, rate: number): Float32Array {
  const n = Math.round(v.seconds * rate);
  const out = new Float32Array(n);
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
