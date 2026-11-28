import { afterEach, expect, it, vi } from 'vitest';
import type { Media } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import * as images from '../src/shared/media-source.ts';
import { createSignal } from '../src/shared/signal.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { mountMedia } from '../src/views/media.ts';
import { createPlayer } from '../src/views/player.ts';
import type { ViewEnv } from '../src/views/registry.ts';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
});

function viewer(media: readonly Media[]) {
  setLang('en');
  const instance = 'media-lifetime';
  saveViewState(instance, { media });
  const el = document.createElement('div');
  document.body.append(el);
  const env = {
    instance,
    visible: createSignal(true),
    setTitle: vi.fn(),
    close: vi.fn(),
  } as unknown as ViewEnv;
  return { el, dispose: mountMedia(el, env) };
}

it.each([false, true])('releases a hidden closed picture after loaded=%s', (loaded) => {
  const view = viewer([{ type: 'image', url: 'https://images.test/closed-picture.png' }]);
  const img = view.el.querySelector('img')!;
  expect(img.hasAttribute('src')).toBe(true);
  if (loaded) img.dispatchEvent(new Event('load'));
  view.el.remove(); // A tab hidden behind another is already detached when it closes.
  view.dispose();
  expect(img.hasAttribute('src')).toBe(false);
  expect(img.parentElement).toBeNull();
  img.dispatchEvent(new Event('error'));
  expect(view.el.querySelector('.fstate')).toBeNull();
});

it('releases the previous pending picture without cancelling its replacement', () => {
  const view = viewer([
    { type: 'image', url: 'https://images.test/previous-picture.png' },
    { type: 'image', url: 'https://images.test/next-picture.png' },
  ]);
  const first = view.el.querySelector('img')!;
  view.el.querySelectorAll<HTMLButtonElement>('.mbar button')[1]!.click();
  const next = view.el.querySelector('img')!;
  expect(next).not.toBe(first);
  expect(first.hasAttribute('src')).toBe(false);
  expect(next.getAttribute('src')).toBe('https://images.test/next-picture.png');
  first.dispatchEvent(new Event('error'));
  expect(view.el.querySelector('img')).toBe(next);
  view.dispose();
});

it('releases a pending video poster when its player is disposed', () => {
  const load = vi.spyOn(images, 'loadImage');
  const player = createPlayer(
    {
      type: 'video',
      url: 'https://images.test/video.mp4',
      thumb: 'https://images.test/poster.png',
    },
    { start: false, position: vi.fn(), failed: vi.fn() },
  );
  const poster = load.mock.calls[0]![0];
  expect(poster.hasAttribute('src')).toBe(true);
  player.dispose();
  expect(poster.hasAttribute('src')).toBe(false);
  expect(poster.parentNode).toBeNull();
  poster.dispatchEvent(new Event('load'));
  expect(player.el.hasAttribute('poster')).toBe(false);
});

it('keeps a shared pending image alive for the remaining media view', async () => {
  const media = [{ type: 'image' as const, url: 'https://images.test/shared-picture.png' }];
  const first = viewer(media);
  const second = viewer(media);
  const primary = first.el.querySelector('img')!;
  const remaining = second.el.querySelector('img')!;
  expect(remaining.hasAttribute('src')).toBe(false);
  first.el.remove();
  first.dispose();
  expect(primary.parentElement).toBeNull();
  expect(primary.hasAttribute('src')).toBe(true);
  primary.dispatchEvent(new Event('load'));
  expect(primary.hasAttribute('src')).toBe(false);
  expect(remaining.getAttribute('src')).toBe(media[0]!.url);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(primary.parentNode).toBeNull();
  second.dispose();
  second.dispose();
  expect(remaining.hasAttribute('src')).toBe(false);
});
