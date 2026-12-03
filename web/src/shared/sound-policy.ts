import type { Settings } from './settings.ts';

export type SoundKind = 'bubble' | 'pop' | 'tink';
const priority: readonly SoundKind[] = ['tink', 'pop', 'bubble'];
export const gainFor = (volume: number): number => Math.max(0, Math.min(100, volume)) / 100;

export function soundAllowed(settings: Settings, kind: SoundKind, visible: boolean): boolean {
  return (
    visible &&
    settings.soundOn &&
    (kind === 'bubble'
      ? settings.soundTimeline
      : kind === 'pop'
        ? settings.soundNotify
        : settings.soundMine)
  );
}

export function timelineSound(input: {
  live: boolean;
  own: boolean;
  muted: boolean;
  focused: boolean;
  visible: boolean;
  enabled: boolean;
}): boolean {
  return (
    input.live && !input.own && !input.muted && input.focused && input.visible && input.enabled
  );
}

type Lock = (kind: SoundKind, play: () => boolean) => void;
/** A short coalescing turn arbitrates simultaneous kinds before taking a cross-page lock. */
export function createSoundPolicy(
  lock: Lock,
  play: (kind: SoundKind, preview: boolean) => boolean,
  now = () => performance.now(),
) {
  const pending = new Map<SoundKind, boolean>();
  const last = new Map<SoundKind, number>();
  let latest = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    timer = undefined;
    const kind = priority.find((k) => pending.has(k));
    const preview = kind !== undefined && pending.get(kind) === true;
    pending.clear();
    if (!kind || now() - latest < 250 || now() - (last.get(kind) ?? -Infinity) < 2000) return;
    lock(kind, () => {
      if (
        now() - latest < 250 ||
        now() - (last.get(kind) ?? -Infinity) < 2000 ||
        !play(kind, preview)
      )
        return false;
      latest = now();
      last.set(kind, latest);
      return true;
    });
  };
  return {
    offer(kind: SoundKind, preview = false): void {
      pending.set(kind, preview || pending.get(kind) === true);
      timer ??= setTimeout(flush, 35);
    },
    clear(): void {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
    },
  };
}

export function lockSound(kind: SoundKind, play: () => boolean): void {
  if (!navigator.locks) {
    play();
    return;
  }
  void navigator.locks
    .request(`lava89-sound:${kind}`, { ifAvailable: true }, async (lock) => {
      if (lock && play()) await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    })
    .catch(() => {});
}
