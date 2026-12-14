// The player box of a stream tab: 16:9, shaped before anything loads, never starting by itself. A press plays the
// stream (or, once it ended, its recording) in the browser's own <video>. HLS plays only where the browser plays it
// natively; elsewhere, and whenever the stream fails, the box says why in words and offers to open the stream
// elsewhere or copy its address. No playback library is loaded.
import type { LiveRow } from '../engine/protocol.ts';
import { openExternal } from '../shared/external-links.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { keepMediaPreferences } from '../shared/media-preferences.ts';
import { playbackSource } from '../shared/media-source.ts';
import { liveThumb } from './live-parts.ts';
import { copy } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** A stream that has shown no picture this long after the press is reported as not starting. */
const STALL_MS = 20_000;

type Mode = 'idle' | 'connecting' | 'playing' | 'failed';
type Failure = 'network' | 'format' | 'source' | 'stalled';

export const isHls = (url: string): boolean =>
  URL.canParse(url) && /\.m3u8$/i.test(new URL(url).pathname);

let probe: HTMLVideoElement | undefined;
/** Whether this browser plays HLS in a plain <video> (Safari, iOS, some Android and Chromium builds). */
export const nativeHls = (): boolean =>
  (probe ??= document.createElement('video')).canPlayType('application/vnd.apple.mpegurl') !== '';

/** The address a press would play, as published: the recording once the stream ended, otherwise the stream. */
const published = (r: LiveRow): string | undefined =>
  r.state === 'ended' ? r.recording : (r.streaming ?? r.recording);
/** What a press would play: the published address only when it passes media admission (playbackSource). */
export const playable = (r: LiveRow): string | undefined => {
  const url = published(r);
  return url ? playbackSource(url) : undefined;
};

export function createLivePlayer(
  env: ViewEnv,
  first: LiveRow,
): { el: HTMLElement; update(r: LiveRow): void; dispose(): void } {
  let row = first;
  let mode: Mode = 'idle';
  let failure: Failure | undefined;
  let video: HTMLVideoElement | undefined;
  let stall: ReturnType<typeof setTimeout> | undefined;
  let drawn = '';
  let poster = liveThumb(row, 'lg');
  let posterOf = row.image;
  const over = h('div', { class: 'lover', role: 'status' });
  const box = h('div', { class: 'lplayer' }, poster.el, over);
  const stage = h('div', { class: 'lstage' }, box);

  const stop = (): void => {
    clearTimeout(stall);
    if (!video) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    video = undefined;
  };
  const fail = (why: Failure): void => {
    stop();
    mode = 'failed';
    failure = why;
    draw();
  };
  const play = (url: string): void => {
    stop();
    mode = 'connecting';
    failure = undefined;
    const v = h('video', { controls: true, preload: 'none' });
    v.setAttribute('playsinline', '');
    keepMediaPreferences(v);
    v.addEventListener('playing', () => {
      clearTimeout(stall);
      if (mode !== 'playing') (mode = 'playing'), draw();
    });
    v.addEventListener('ended', () => {
      stop();
      mode = 'idle';
      draw();
    });
    v.addEventListener('error', () => {
      const code = v.error?.code;
      // Browsers report an unreachable address and an unplayable format alike as code 4, so it names both.
      fail(code === 3 ? 'format' : code === 4 ? 'source' : 'network');
    });
    stall = setTimeout(() => mode === 'connecting' && fail('stalled'), STALL_MS);
    video = v;
    box.append(v);
    v.src = url;
    // Chromium refuses play() this way for an unreachable address too, so it is not taken as a format verdict.
    v.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'NotSupportedError' && mode === 'connecting')
        fail('source');
    });
    draw();
  };

  const elsewhere = (): HTMLElement =>
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: (e: Event) =>
          openExternal(`https://njump.me/${encodeURIComponent(row.naddr)}`, e as MouseEvent),
      },
      icon('external'),
      t('live.openElsewhere'),
    );
  const copyUrl = (url: string): HTMLElement =>
    h(
      'button',
      { class: 'btn', type: 'button', onclick: () => void copy(env, url) },
      icon('copy'),
      t('live.copyStream'),
    );
  const say = (key: Key, vars?: Record<string, string>): HTMLElement => h('p', null, t(key, vars));
  const draw = (): void => {
    const url = playable(row);
    const sig = JSON.stringify([mode, failure, row.state, url, row.starts, getLang()]);
    box.classList.toggle('on', mode === 'playing');
    if (sig === drawn) return;
    drawn = sig;
    const parts: (HTMLElement | null)[] = [];
    if (mode === 'playing') parts.length = 0;
    else if (mode === 'connecting') parts.push(say('live.connecting'));
    else if (mode === 'failed' && url) {
      parts.push(
        say(`live.failed.${failure ?? 'network'}`),
        h(
          'div',
          { class: 'lacts' },
          h(
            'button',
            { class: 'btn primary', type: 'button', onclick: () => play(url) },
            t('live.retry'),
          ),
          elsewhere(),
          copyUrl(url),
        ),
      );
    } else if (!url)
      parts.push(
        say(
          published(row)
            ? 'live.blockedStream'
            : row.state === 'ended'
              ? 'live.endedNoRecording'
              : 'live.noStream',
        ),
        h('div', { class: 'lacts' }, elsewhere()),
      );
    else if (isHls(url) && !nativeHls())
      parts.push(say('live.hls'), h('div', { class: 'lacts' }, elsewhere(), copyUrl(url)));
    else {
      if (row.state === 'planned' && row.starts !== undefined) {
        const time = noteTime(row.starts, Date.now(), {
          relative: env.settings.get().relativeTime,
          lang: getLang(),
        });
        parts.push(h('p', { title: fullTime(row.starts) }, t('live.starts', { time })));
      }
      if (row.state === 'quiet') parts.push(say('live.quietNote'));
      const label: Key =
        row.state === 'ended'
          ? 'live.playRecording'
          : row.state === 'live'
            ? 'live.play'
            : 'live.tryPlay';
      parts.push(
        h(
          'button',
          { class: 'btn primary lplay', type: 'button', onclick: () => play(url) },
          icon('play'),
          t(label),
        ),
      );
    }
    over.hidden = mode === 'playing';
    replaceChildren(over, ...parts);
  };
  const offVisible = env.visible.subscribe((on) => void (on || video?.pause()));
  draw();
  return {
    el: stage,
    update(r) {
      row = r;
      if (r.image !== posterOf) {
        poster.release();
        const next = liveThumb(r, 'lg');
        poster.el.replaceWith(next.el);
        poster = next;
        posterOf = r.image;
      }
      // A stream that is playing keeps playing through updates; an address change only applies to the next press.
      draw();
    },
    dispose() {
      offVisible();
      stop();
      poster.release();
    },
  };
}
