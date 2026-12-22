// Pieces the Live tab and a stream tab share: the state badge, the one-line facts under a title, the picture.
// Every state and time comes from the engine's LiveRow; nothing here reads an event or a clock rule of its own.
import type { LiveRow } from '../engine/protocol.ts';
import { countText, fullTime, noteTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { loadImage } from '../shared/media-source.ts';
import { retireImage } from './image-retirement.ts';
import { faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** The engine serves `live` and `stream` (protocol 35). Nothing about Live is drawn for one that does not. */
export const LIVE_SINCE = 35;

export const liveTitle = (r: Pick<LiveRow, 'title'>): string =>
  r.title.trim() || t('live.untitled');

const when = (env: ViewEnv, ms: number): string =>
  noteTime(ms, Date.now(), { relative: env.settings.get().relativeTime, lang: getLang() });

/** The red mark is for streams the engine judged on air; nothing else is drawn as live. */
export const liveBadge = (r: LiveRow): HTMLElement | null =>
  r.state === 'live' ? h('span', { class: 'lbadge' }, h('i'), t('live.badge')) : null;

/** One muted line of facts: viewers and start for a live stream, the start for a planned one, the last update
 * for a quiet one, the end for an ended one; then up to three topics. */
export function liveFacts(r: LiveRow, env: ViewEnv, topics = 3): HTMLElement {
  const lang = getLang();
  const parts: (string | HTMLElement)[] = [];
  const time = (key: Parameters<typeof t>[0], ms: number): HTMLElement =>
    h('time', { title: fullTime(ms) }, t(key, { time: when(env, ms) }));
  if (r.state === 'live') {
    if (r.viewers !== undefined)
      parts.push(t('live.viewers', { n: countText(r.viewers, false, lang) }));
    if (r.starts !== undefined && r.starts <= Date.now()) parts.push(time('live.since', r.starts));
  } else if (r.state === 'planned') {
    if (r.starts !== undefined) parts.push(time('live.starts', r.starts));
  } else if (r.state === 'quiet') parts.push(time('live.updated', r.updatedAt));
  else parts.push(time('live.endedAt', r.ends ?? r.updatedAt));
  for (const topic of r.topics.slice(0, topics)) parts.push(`#${topic}`);
  const line = h('div', { class: 'lfacts muted' });
  parts.forEach((p, i) =>
    line.append(...(i ? [h('span', { 'aria-hidden': 'true' }, '·')] : []), p),
  );
  return line;
}

/** The host's face and name, then (when someone else published the stream) a faint "published by" with that name.
 * Only the publisher signed the stream; a host it names is its claim until the host's own proof checks out, so the
 * host's tooltip says which (LiveRow.hostProof). `extra` follows the host, before the publisher line. */
export function liveHost(r: LiveRow, env: ViewEnv, extra?: HTMLElement | null): HTMLElement {
  const name = nameButton(r.host, env);
  if (r.hostProof !== 'publisher')
    name.title += `\n${t(r.hostProof === 'proven' ? 'live.host.proven' : 'live.host.claimed')}`;
  const line = h('div', { class: 'lhost' }, faceButton(r.host, env, 'av sm'), name, extra ?? null);
  if (r.publisher) {
    const [before = '', after = ''] = t('live.publisher', { name: '\u0000' }).split('\u0000');
    line.append(
      h(
        'span',
        { class: 'lvia faint' },
        before,
        nameButton(r.publisher, env, 'name lvia-name'),
        after,
      ),
    );
  }
  return line;
}

/** Up to six other participants' faces, then "+N" for the rest the engine counted (LiveRow.participantCount, which
 * excludes the host): the stream names more people than the faces show, and the number says so. */
export function livePeople(r: LiveRow, env: ViewEnv): HTMLElement | null {
  const faces = r.people.map((p) => faceButton(p, env, 'av sm'));
  const rest = Math.max(0, (r.participantCount ?? 0) - r.people.length);
  if (!faces.length && !rest) return null;
  const n = countText(rest, false, getLang());
  const more = rest
    ? h('span', { class: 'lmore', title: t('live.morePeople', { n }) }, `+${n}`)
    : null;
  return h('span', { class: 'lpeople' }, ...faces, more);
}

/** The stream's picture in a 16:9 box that has its shape before it loads; without one (or when it fails), a quiet
 * box with a play mark. `release` must be called when the box leaves for good. */
export function liveThumb(r: LiveRow, cls: string): { el: HTMLElement; release: () => void } {
  const box = h(
    'div',
    { class: `lthumb ${cls}` },
    h('span', { class: 'lthumb-mark' }, icon('play')),
  );
  if (!r.image) return { el: box, release: () => {} };
  const img = h('img', { alt: '', decoding: 'async', draggable: 'false' });
  const failed = (): void => img.remove();
  const loaded = (): void => box.classList.add('loaded');
  img.addEventListener('load', loaded);
  const stop = loadImage(img, r.image, failed, undefined, {
    class: 'media',
    slot: 'link-picture',
    lane: 'L2',
  });
  box.prepend(img);
  return {
    el: box,
    release: () => {
      img.removeEventListener('load', loaded);
      retireImage(img, stop);
    },
  };
}
