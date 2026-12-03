// Test-only instrumentation: count actual source starts and time synthesis through the final buffer copy.
export function installSoundProbe(captureSamples) {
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
    const kind = { 0.16: 'bubble', 0.22: 'pop', 0.13: 'shupo' }[
      Math.round((length / rate) * 100) / 100
    ];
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
          if (globalThis.soundDecoded === 3)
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
        gain: gain?.gain?.value,
        rate: node.playbackRate.value,
        ...capture,
      });
    };
    return node;
  };
}
