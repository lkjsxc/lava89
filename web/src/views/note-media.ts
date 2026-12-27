// The pictures of a note. Every box has its final shape before anything loads (the size from the note's imeta
// when it gave one, a fixed ratio otherwise) and a quiet tint of its own in both themes, so a late image fills its
// place and never moves what is being read. A press opens the media tab right after the one being read, in the same
// tile; the address is still a real link, so a middle click opens the file itself.
import type { Media } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import {
  type ImageRelease,
  loadImage,
  loadPlayable,
  mediaHost,
  mediaSource,
} from '../shared/media-source.ts';
import { readNoteState, writeNoteState } from '../shared/note-state.ts';
import { learnMediaSize, mediaSize } from '../shared/public-media.ts';
import { retireImage } from './image-retirement.ts';
import { keepNoteAudio } from './note-audio.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import type { ViewEnv } from './registry.ts';

const directImages = new WeakMap<HTMLElement, ImageRelease>(); // Direct boxes own loads outside the feed queue.
export function disposeNoteImages(root: HTMLElement): void {
  for (const box of [root, ...root.querySelectorAll<HTMLElement>('.mbox')]) {
    const release = directImages.get(box);
    directImages.delete(box);
    release?.();
  }
}

const UNKNOWN = 1.5; // the box of a file whose size nobody said
const WIDEST = 8; // a longer strip stays whole inside a box of this shape, so it can still be pressed

/** A file of unknown size has said its size in its 3:2 box. The box only ever gets smaller: a narrower picture keeps
 * the height and takes the box in to its own width; a wider one is drawn as if its size had been known, so the box
 * gives up the height it does not fill. The list keeps the reader's place (feed-place.ts). */
function settle(box: HTMLElement, w: number, h: number): void {
  const r = w / h;
  if (!Number.isFinite(r) || r <= 0) return;
  if (r < UNKNOWN) {
    const { height } = box.getBoundingClientRect();
    if (!height) return;
    box.style.height = `${height}px`;
    box.style.width = `${Math.max(height * r, 40)}px`;
    box.style.aspectRatio = 'auto';
  } else {
    box.style.setProperty('--r', Math.min(WIDEST, r).toFixed(4));
    box.style.setProperty('--w', `${w}px`);
  }
  box.classList.toggle('fit', r > WIDEST);
  box.dispatchEvent(new Event('note-geometry-changed', { bubbles: true }));
}

export function mediaGrid(
  media: readonly Media[],
  env: ViewEnv,
  title: string,
  noteId?: string,
  queueImage?: NoteImageQueue,
  /** A reference's small grid: a video without a poster waits for a press instead of reading its metadata. */
  still = false,
): HTMLElement | null {
  if (!media.length) return null;
  const one = media.length === 1;
  const cell = (m: Media, index: number): HTMLElement => {
    if (
      noteId &&
      m.sensitive &&
      !env.settings.get().showSensitive &&
      !readNoteState(env.instance, noteId).warning &&
      !readNoteState(env.instance, noteId).media?.includes(m.url)
    ) {
      const show = h('button', { class: 'mbox cw' }, t('media.reveal'));
      show.addEventListener('click', (e) => {
        e.stopPropagation();
        const seen = readNoteState(env.instance, noteId).media ?? [];
        writeNoteState(env.instance, noteId, { media: [...seen, m.url].slice(-16) });
        const revealed = cell(m, index);
        show.replaceWith(revealed);
        revealed.dispatchEvent(new Event('note-content-changed', { bubbles: true }));
      });
      return show;
    }
    // One picture keeps its own ratio (within reason) and is never drawn larger than it is; a picture of unknown
    // size gets a 3:2 box and is fitted into it whole. Several share a grid of squares.
    const size = m.w && m.h ? { w: m.w, h: m.h } : mediaSize(m.thumb ?? m.url);
    const sized = size !== undefined;
    const ratio = size ? Math.min(WIDEST, Math.max(0.4, size.w / size.h)) : UNKNOWN;
    const style = one
      ? `--r:${ratio.toFixed(4)};${size ? `--w:${size.w}px;` : ''}`
      : 'aspect-ratio:1 / 1;';
    const box: HTMLElement = h('a', {
      class: one && (!size || size.w / size.h > WIDEST) ? 'mbox fit' : 'mbox',
      href: m.url,
      target: '_blank',
      rel: 'noopener noreferrer',
      style: `${style}${m.color ? `background:${m.color}` : ''}`,
      title: m.alt ?? '',
      'aria-label': m.alt || t('media.view'),
    });
    box.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) return; // the browser's own "open in a new tab"
      e.preventDefault();
      env.open('media', { media, index, title }, { split: e.shiftKey, from: box });
    });
    // A file that cannot be had leaves its box in place, saying where it would have come from.
    const gone = (): void => {
      box.classList.add('gone');
      box.replaceChildren(h('span', { class: 'mgone' }, mediaHost(m.url)));
    };
    if (!mediaSource(m.url)) {
      gone();
      return box;
    }
    if (m.type === 'audio') {
      const audio = h('audio', {
        controls: true,
        preload:
          noteId && readNoteState(env.instance, noteId).audio?.[String(index)]
            ? 'metadata'
            : 'none',
      });
      const wrap = h('div', { class: 'mbox audio' }, audio);
      if (noteId) keepNoteAudio(audio, env, noteId, String(index));
      loadPlayable(
        audio,
        m.url,
        () => {
          gone();
          wrap.replaceWith(box);
        },
        { class: 'media', slot: 'media-playback', lane: 'Unknown', view: env.instance },
      );
      return wrap;
    }
    if (m.type === 'image' || m.thumb) {
      const load = (done?: () => void): ImageRelease => {
        const img = h('img', {
          alt: m.alt ?? '',
          loading: queueImage ? 'eager' : 'lazy',
          fetchpriority: 'low',
          decoding: 'async',
        });
        box.prepend(img);
        const loaded = (): void => {
          if (img.parentElement !== box) return;
          learnMediaSize(m.thumb ?? m.url, img.naturalWidth, img.naturalHeight);
          if (one && !sized) settle(box, img.naturalWidth, img.naturalHeight);
        };
        if (m.type === 'image') img.addEventListener('load', loaded);
        if (done) img.addEventListener('load', done, { once: true });
        const cancel = loadImage(
          img,
          m.thumb ?? m.url,
          () => {
            gone();
            box.removeAttribute('data-feed-image');
            done?.();
          },
          done ? 20_000 : undefined,
          {
            class: 'media',
            slot: m.type === 'image' ? 'note-image' : 'poster',
            view: env.instance,
            lane: 'Unknown',
          },
        );
        return (handoff) => {
          img.removeEventListener('load', loaded);
          if (done) img.removeEventListener('load', done);
          retireImage(img, () => cancel(handoff));
        };
      };
      if (m.type !== 'image') box.append(h('span', { class: 'mplay' }, icon('play')));
      if (queueImage) queueImage(box, load, m.thumb ?? m.url);
      else directImages.set(box, load());
    } else {
      const video = h('video', {
        preload: still ? 'none' : 'metadata',
        muted: true,
        playsinline: true,
      });
      video.addEventListener('loadedmetadata', () => {
        if (one && !sized) settle(box, video.videoWidth, video.videoHeight);
      });
      box.append(video, h('span', { class: 'mplay' }, icon('play')));
      loadPlayable(video, m.url, gone, {
        class: 'media',
        slot: 'media-playback',
        lane: 'Unknown',
        view: env.instance,
      });
    }
    return box;
  };
  return h(
    'div',
    { class: `media n${Math.min(media.length, 4)}` },
    media.slice(0, 4).map(cell),
    media.length > 4 ? h('span', { class: 'mmore' }, `+${media.length - 4}`) : null,
  );
}

/** An article's cover: a 2:1 box tinted before the file loads, the picture cropped to it. A press opens it in a
 * media tab, as a note's picture; the box is released with the note's other pictures. */
export function coverBox(url: string, env: ViewEnv, title: string, alt: string): HTMLElement {
  const media: readonly Media[] = [{ type: 'image', url, alt }];
  const box: HTMLElement = h('a', {
    class: 'mbox acover',
    href: url,
    target: '_blank',
    rel: 'noopener noreferrer',
    'aria-label': alt,
  });
  box.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    env.open('media', { media, index: 0, title }, { split: e.shiftKey, from: box });
  });
  const img = h('img', { alt, loading: 'lazy', decoding: 'async', fetchpriority: 'low' });
  box.append(img);
  const gone = (): void => {
    box.classList.add('gone');
    box.replaceChildren(h('span', { class: 'mgone' }, mediaHost(url)));
  };
  const cancel = loadImage(img, url, gone, undefined, {
    class: 'media',
    slot: 'note-image',
    view: env.instance,
    lane: 'Unknown',
  });
  directImages.set(box, (handoff) => retireImage(img, () => cancel(handoff)));
  return box;
}
