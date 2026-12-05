// Which lava89 this is, in words: the build's version and commit, how it runs, and whether its engine has answered.
// The build facts are constants of the bundle, so they are there before the engine, offline and in the native shell.
import type { Engine } from '../engine/client.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';

type Info = ReturnType<Engine['info']['get']>;

/** `0.4.106 (7c0de4e0d)`. */
export const buildText = (): string => `${__VERSION__} (${__COMMIT__})`;

/** The engine says its name and protocol once, when it is ready; until then it is starting. */
export const engineText = (info: Info): string =>
  info ? t('about.engineReady', { name: info.engine, n: info.version }) : t('about.engineWait');

export function runsAs(): Key {
  if ((globalThis as { __LAVA89_NATIVE__?: boolean }).__LAVA89_NATIVE__) return 'about.runs.native';
  const alone =
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone) ||
    matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)')
      .matches;
  return alone ? 'about.runs.installed' : 'about.runs.browser';
}

/** One line to paste into a report. English on purpose: it is read by whoever fixes the bug. */
export const reportLine = (info: Info): string =>
  `lava89 ${buildText()}, ${info ? `engine ${info.engine} protocol ${info.version}` : 'engine not ready'}, ${
    { 'about.runs.native': 'native app', 'about.runs.installed': 'installed web app' }[
      runsAs() as string
    ] ?? 'browser tab'
  }`;

/** The facts as the rows of a `dl.facts`, following the engine without asking it again, and what stops that. */
export function buildFacts(engine: Engine): { rows: HTMLElement[]; dispose(): void } {
  const state = h('dd', { class: 'about-engine' });
  const rows = [
    h('dt', null, t('about.version')),
    h('dd', { class: 'about-build' }, buildText()),
    h('dt', null, t('about.engine')),
    state,
    h('dt', null, t('about.runs')),
    h('dd', null, t(runsAs())),
  ];
  const show = (info: Info): void => {
    state.textContent = engineText(info);
    state.classList.toggle('muted', !info);
  };
  show(engine.info.get());
  return { rows, dispose: engine.info.subscribe(show) };
}
