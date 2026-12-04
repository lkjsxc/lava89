import type { Settings } from './settings.ts';

type ActSound = 'react' | 'repost';
export type SoundKind = 'bubble' | 'pop' | 'tink' | ActSound;
const priority: readonly SoundKind[] = ['tink', 'react', 'repost', 'pop', 'bubble'];
const minimumGap = 250;
const isActSound = (kind: SoundKind): kind is ActSound => kind === 'react' || kind === 'repost';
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
  // Retain at most one full transport window of accepted actions during a burst.
  const acts: ActSound[] = [];
  let latest = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remainingGap = (): number => minimumGap - (now() - latest);
  const cooling = (kind: SoundKind): boolean =>
    !isActSound(kind) && now() - (last.get(kind) ?? -Infinity) < 2000;
  const flush = (): void => {
    timer = undefined;
    const act = acts[0];
    const kind = act ?? priority.find((k) => pending.has(k));
    const preview = !act && kind !== undefined && pending.get(kind) === true;
    pending.clear();
    if (!kind) return;
    const gap = remainingGap();
    if (gap > 0) {
      if (act) timer = setTimeout(flush, gap);
      return;
    }
    if (cooling(kind)) return;
    const run = (): boolean => {
      if (remainingGap() > 0 || cooling(kind) || !play(kind, preview)) return false;
      latest = now();
      last.set(kind, latest);
      return true;
    };
    // Delivery is addressed to the action's originating client. Each accepted action gets its turn.
    if (isActSound(kind)) run();
    else lock(kind, run);
    if (act) {
      acts.shift();
      if (acts.length) timer = setTimeout(flush, Math.max(0, remainingGap()));
    }
  };
  return {
    offer(kind: SoundKind, preview = false): void {
      if (!preview && isActSound(kind)) {
        if (acts.length < 64) acts.push(kind);
      } else pending.set(kind, preview || pending.get(kind) === true);
      timer ??= setTimeout(flush, 35);
    },
    clear(): void {
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
      acts.length = 0;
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
