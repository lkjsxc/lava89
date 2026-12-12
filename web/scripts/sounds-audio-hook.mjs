import { writeFileSync } from 'node:fs';
import { VOICES } from '../src/shared/sound-voices.ts';

/** The probe's argument: each voice is known by its length in hundredths of a second; the sent voice reads `shupo`. */
export const soundProbe = (captureSamples) => ({
  captureSamples,
  kinds: Object.fromEntries(
    Object.entries(VOICES).map(([kind, v]) => [
      Math.round(v.seconds * 100) / 100,
      kind === 'tink' ? 'shupo' : kind,
    ]),
  ),
});

// Test-only instrumentation: count actual source starts and time synthesis through the final buffer copy.
export function installSoundProbe({ captureSamples, kinds }) {
  const AC = globalThis.AudioContext;
  if (!AC) return;
  globalThis.soundStarts = [];
  globalThis.soundDecoded = 0;
  const kindFor = new WeakMap();
  const create = AC.prototype.createBuffer;
  let start;
  globalThis.soundBytes = 0;
  globalThis.soundRate = 0;
  globalThis.soundGenerationMs = 0;
  const Native = AC;
  globalThis.AudioContext = class extends Native {
    constructor(...args) {
      super(...args);
      start = performance.now();
    }
  };
  AC.prototype.createBuffer = function (channels, length, rate) {
    const buffer = create.call(this, channels, length, rate);
    const kind = kinds[Math.round((length / rate) * 100) / 100];
    if (kind) {
      kindFor.set(buffer, kind);
      globalThis.soundBytes += channels * length * 4;
      globalThis.soundRate = rate;
      const channel = buffer.getChannelData.bind(buffer);
      buffer.getChannelData = (index) => {
        const samples = channel(index);
        const set = samples.set.bind(samples);
        samples.set = (...args) => {
          set(...args);
          globalThis.soundDecoded++;
          globalThis.soundGenerationMs = performance.now() - start;
        };
        return samples;
      };
    }
    return buffer;
  };
  const source = AC.prototype.createBufferSource;
  AC.prototype.createBufferSource = function () {
    const node = source.call(this);
    let gain;
    const connect = node.connect.bind(node);
    node.connect = (target, ...args) => {
      gain = target;
      return connect(target, ...args);
    };
    const start = node.start.bind(node);
    node.start = (...args) => {
      const buffer = node.buffer;
      const capture =
        captureSamples && buffer
          ? { sampleRate: buffer.sampleRate, samples: Array.from(buffer.getChannelData(0)) }
          : {};
      start(...args);
      globalThis.soundStarts.push({
        kind: kindFor.get(buffer),
        at: performance.timeOrigin + performance.now(),
        gain: gain?.gain?.value,
        rate: node.playbackRate.value,
        ...capture,
      });
    };
    return node;
  };
}

export function writeSoundWav(file, { sampleRate, samples }) {
  // IEEE Float32 stores the source samples before gain without quantization.
  const wav = Buffer.alloc(56 + samples.length * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('fact', 36);
  wav.writeUInt32LE(4, 40);
  wav.writeUInt32LE(samples.length, 44);
  wav.write('data', 48);
  wav.writeUInt32LE(samples.length * 4, 52);
  samples.forEach((sample, i) => wav.writeFloatLE(sample, 56 + i * 4));
  writeFileSync(file, wav);
}
