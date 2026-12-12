import type { SettingsStore } from './settings.ts';
import {
  createSoundPolicy,
  gainFor,
  lockSound,
  type SoundKind,
  soundAllowed,
} from './sound-policy.ts';
import { draw, VOICES } from './sound-voices.ts';

const kinds = Object.keys(VOICES) as SoundKind[];
type AudioSession = { audioSession?: { type: string } };
let current: ReturnType<typeof createSounds> | undefined;

export function installSounds(settings: SettingsStore): () => void {
  const sounds = createSounds(settings);
  current = sounds;
  return () => {
    sounds.dispose();
    if (current === sounds) current = undefined;
  };
}
export const unlockSounds = (): void => current?.unlock();
export const previewSound = (kind: SoundKind): void => current?.preview(kind);
export const offerSound = (kind: SoundKind): void => current?.offer(kind);

export function createSounds(settings: SettingsStore) {
  let context: AudioContext | undefined;
  let resuming: Promise<void> | undefined;
  const buffers = new Map<SoundKind, AudioBuffer>();
  let disposed = false;
  let previewToken = 0;
  const visible = () => document.visibilityState === 'visible';
  const unlock = (): void => {
    if (disposed) return;
    try {
      if (!context) {
        const session = (navigator as Navigator & AudioSession).audioSession;
        try {
          if (session) session.type = 'ambient';
        } catch {}
        context = new AudioContext();
        const ctx = context;
        for (const kind of kinds) {
          const samples = draw(VOICES[kind], ctx.sampleRate);
          const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
          buffer.getChannelData(0).set(samples);
          buffers.set(kind, buffer);
        }
      }
      if (context.state !== 'running') resuming = context.resume().catch(() => {});
    } catch {
      // Unsupported or denied audio must never affect reading or sending.
    }
  };
  const play = (kind: SoundKind, preview = false): boolean => {
    const buffer = buffers.get(kind);
    if (
      !visible() ||
      disposed ||
      !context ||
      context.state !== 'running' ||
      !buffer ||
      (!preview && !soundAllowed(settings.get(), kind, true))
    )
      return false;
    try {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      // The frequent knock varies a little so a busy timeline does not repeat one exact sound; the chime stays in tune.
      if (kind === 'bubble') source.playbackRate.value = 0.96 + Math.random() * 0.08;
      gain.gain.value = gainFor(settings.get().soundVolume);
      source.connect(gain).connect(context.destination);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
      };
      source.start();
      return true;
    } catch {
      return false;
    }
  };
  const policy = createSoundPolicy(lockSound, play);
  const gesture = (): void => {
    if (settings.get().soundOn) unlock();
  };
  const visibility = (): void => {
    if (!visible()) policy.clear();
  };
  window.addEventListener('pointerdown', gesture, true);
  window.addEventListener('keydown', gesture, true);
  document.addEventListener('visibilitychange', visibility);
  const off = settings.subscribe((s) => {
    if (!s.soundOn) policy.clear();
  });
  return {
    unlock,
    offer(kind: SoundKind): void {
      if (
        context?.state === 'running' &&
        buffers.has(kind) &&
        soundAllowed(settings.get(), kind, visible())
      )
        policy.offer(kind);
    },
    preview(kind: SoundKind): void {
      unlock();
      const token = ++previewToken;
      const ready = (): void => {
        if (
          token === previewToken &&
          !disposed &&
          context?.state === 'running' &&
          buffers.has(kind)
        )
          policy.offer(kind, true);
      };
      if (buffers.has(kind) && context?.state === 'running') ready();
      else void resuming?.then(ready);
    },
    dispose(): void {
      disposed = true;
      policy.clear();
      off();
      window.removeEventListener('pointerdown', gesture, true);
      window.removeEventListener('keydown', gesture, true);
      document.removeEventListener('visibilitychange', visibility);
      void context?.close().catch(() => {});
    },
  };
}
