// One timestamp renderer for note headers, action headings and opened actor lists.
import { fullTime, noteTime, relativeTime } from '../shared/format.ts';
import { type Child, h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import type { SettingsStore } from '../shared/settings.ts';
import type { ViewEnv } from './registry.ts';

export function stampTime(
  at: number,
  env: ViewEnv,
  options: {
    latest?: boolean;
    shown?: Child;
    live?: boolean;
    className?: string;
    referenceAt?: number;
  } = {},
): HTMLTimeElement {
  const relative = env.settings.get().relativeTime;
  const time = fullTime(at);
  return h(
    'time',
    {
      title: options.latest ? t('time.latest', { time }) : time,
      class: options.className,
      'data-relative-at': relative && options.live !== false ? at : null,
    },
    options.shown ??
      noteTime(at, relative ? Date.now() : (options.referenceAt ?? Date.now()), {
        relative,
        lang: getLang(),
      }),
  );
}

/** One page clock, no per-row timers or subscriptions. Change only mounted relative time text. */
export function refreshNoteTimes(root: ParentNode, now = Date.now()): void {
  for (const time of root.querySelectorAll<HTMLTimeElement>('time[data-relative-at]')) {
    const shown = relativeTime(Number(time.dataset.relativeAt), now, getLang());
    if (time.textContent !== shown) time.textContent = shown;
  }
}

export function installNoteClock(settings: SettingsStore): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = (): void => refreshNoteTimes(document);
  const sync = (): void => {
    const running = settings.get().relativeTime && !document.hidden;
    if (running && timer === undefined) {
      tick();
      timer = setInterval(tick, 1000);
    } else if (!running && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const off = settings.subscribe(sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    off();
    document.removeEventListener('visibilitychange', sync);
    clearInterval(timer);
  };
}
