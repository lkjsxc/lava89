import { afterEach, expect, it, vi } from 'vitest';
import { type ImageRelease, loadImage } from '../src/shared/media-source.ts';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { retireImage } from '../src/views/image-retirement.ts';
import { disposeLinkCards, linkCards } from '../src/views/link-cards.ts';
import { mediaGrid } from '../src/views/note-media.ts';
import { setup } from './profile-edit-fixture.ts';

const closes: (() => void)[] = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
afterEach(async () => {
  for (const close of closes.splice(0)) close();
  await tick();
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
});

function consumer(url: string, mounted = true) {
  const parent = document.createElement('div');
  const img = document.createElement('img');
  if (mounted) parent.append(img), document.body.append(parent);
  const release = loadImage(img, url, vi.fn());
  let retired = false;
  const close = () => {
    if (retired) return;
    retired = true;
    parent.remove();
    retireImage(img, release);
  };
  closes.push(close);
  return { parent, img, close };
}

it('retires an off-DOM image immediately when no peer needs its source', () => {
  const observe = vi.spyOn(MutationObserver.prototype, 'observe');
  const image = consumer('https://images.test/retire-off-dom.png', false);
  image.close();
  expect(image.img.hasAttribute('src')).toBe(false);
  expect(image.img.parentNode).toBeNull();
  expect(observe).not.toHaveBeenCalled();
});

it('releases the parked primary and its observer after a live peer completes', async () => {
  const url = 'https://images.test/retire-shared-complete.png';
  const first = consumer(url);
  const peer = consumer(url);
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
  first.close();
  expect(first.parent.contains(first.img)).toBe(false);
  expect(first.img.getAttribute('src')).toBe(url);
  expect(peer.img.hasAttribute('src')).toBe(false);
  expect(disconnect).not.toHaveBeenCalled();
  first.img.dispatchEvent(new Event('load'));
  expect(peer.img.getAttribute('src')).toBe(url);
  await tick();
  expect(first.img.parentNode).toBeNull();
  expect(disconnect).toHaveBeenCalledTimes(1);
  peer.img.dispatchEvent(new Event('load'));
  peer.close();
  expect(peer.img.parentNode).toBeNull();
});

it('keeps a remaining peer usable and releases the parked primary after the final peer aborts', async () => {
  const url = 'https://images.test/retire-shared-abort.png';
  const first = consumer(url);
  const second = consumer(url);
  const third = consumer(url);
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
  first.close();
  second.close();
  expect(first.img.getAttribute('src')).toBe(url);
  expect(first.parent.contains(first.img)).toBe(false);
  expect(disconnect).not.toHaveBeenCalled();
  third.close();
  await tick();
  expect(first.img.hasAttribute('src')).toBe(false);
  expect(first.img.parentNode).toBeNull();
  expect(second.img.parentNode).toBeNull();
  expect(third.img.parentNode).toBeNull();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

function queuedPicture(url: string) {
  let load: ((done: () => void) => ImageRelease) | undefined;
  const { env } = setup();
  const grid = mediaGrid([{ type: 'image', url, w: 16, h: 16 }], env, '', undefined, (_, next) => {
    load = next;
  })!;
  document.body.append(grid);
  const done = vi.fn();
  const release = load!(done);
  const img = grid.querySelector('img')!;
  let retired = false;
  const close = (handoff = false) => {
    if (retired) return;
    retired = true;
    grid.remove();
    release(handoff);
  };
  closes.push(close);
  return { grid, img, done, close };
}

it('finishes queued note image retirement after the redraw handoff grace', async () => {
  const url = 'https://images.test/retire-note-handoff.png';
  const image = queuedPicture(url);
  image.close(true);
  expect(image.img.getAttribute('src')).toBe(url);
  expect(image.grid.contains(image.img)).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 120));
  expect(image.img.hasAttribute('src')).toBe(false);
  expect(image.img.parentNode).toBeNull();
  image.img.dispatchEvent(new Event('load'));
  expect(image.done).not.toHaveBeenCalled();
});

it('preserves a live queued-note peer when its shared primary retires', async () => {
  const url = 'https://images.test/retire-note-peer.png';
  const first = queuedPicture(url);
  const peer = queuedPicture(url);
  first.close(true);
  first.img.dispatchEvent(new Event('load'));
  expect(peer.img.getAttribute('src')).toBe(url);
  peer.img.dispatchEvent(new Event('load'));
  expect(peer.done).toHaveBeenCalledTimes(1);
  expect(first.done).not.toHaveBeenCalled();
  await tick();
  expect(first.img.parentNode).toBeNull();
});

function card(url: string) {
  const root = document.createElement('div');
  root.append(
    ...linkCards(
      [
        {
          kind: 'page',
          source: 'https://site.test/page',
          url: 'https://site.test/page',
          title: 'Preview',
          imageUrl: url,
        },
      ],
      DEFAULT_SETTINGS,
    ),
  );
  document.body.append(root);
  const img = root.querySelector('img')!;
  const close = () => {
    root.remove();
    disposeLinkCards(root);
  };
  closes.push(close);
  return { root, img, close };
}

it('retires a detached link-card image idempotently', () => {
  const preview = card('https://images.test/retire-link-card.png');
  preview.close();
  preview.close();
  expect(preview.img.hasAttribute('src')).toBe(false);
  expect(preview.img.parentNode).toBeNull();
});

it('withdraws retired link-card waiters while a live peer finishes', async () => {
  const url = 'https://images.test/retire-card-peer.png';
  const primary = card(url);
  const peer = card(url);
  const retired = Array.from({ length: 6 }, () => card(url));
  for (const preview of retired) preview.close();
  primary.close();
  expect(primary.img.getAttribute('src')).toBe(url);
  expect(primary.root.contains(primary.img)).toBe(false);
  primary.img.dispatchEvent(new Event('load'));
  expect(peer.img.getAttribute('src')).toBe(url);
  for (const preview of retired) expect(preview.img.hasAttribute('src')).toBe(false);
  peer.img.dispatchEvent(new Event('load'));
  await tick();
  expect(primary.img.parentNode).toBeNull();
  expect(peer.root.querySelector('img')).toBe(peer.img);
});
