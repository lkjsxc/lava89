// The size of a picture nobody named: given to the post when it is uploaded here, and taken from the file on arrival.
import { afterEach, expect, it, vi } from 'vitest';
import type { Media, Uploaded } from '../src/engine/protocol.ts';
import { withSize } from '../src/views/compose-picture.ts';
import { disposeNoteImages, mediaGrid } from '../src/views/note-media.ts';
import { setup } from './profile-edit-fixture.ts';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

const sizes = (img: HTMLImageElement, w: number, h: number) =>
  Object.defineProperties(img, { naturalWidth: { value: w }, naturalHeight: { value: h } });

const draft = (w: number, h: number): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = '<a class="tpic"><img></a>';
  sizes(el.querySelector('img')!, w, h);
  return el;
};
const done: Uploaded = { url: 'https://images.test/a.png', type: 'image', mime: 'image/png' };

it('gives an upload the size of the draft picture when the server did not', () => {
  expect(withSize(done, draft(1914, 592))).toEqual({ ...done, w: 1914, h: 592 });
});

it('leaves an upload alone when its size is known, converted, not drawn or not a picture', () => {
  for (const [upload, w] of [
    [{ ...done, w: 10, h: 20 }, 1914],
    [{ ...done, ox: 'f'.repeat(64) }, 1914],
    [done, 0],
    [{ ...done, type: 'video' }, 1914],
  ] as const)
    expect(withSize(upload, draft(w, 592))).toBe(upload);
});

const arrive = (name: string, w: number, h: number) => {
  const media: Media[] = [{ type: 'image', url: `https://images.test/${name}.png` }];
  const grid = mediaGrid(media, setup().env, 'Note')!;
  document.body.append(grid);
  const box = grid.querySelector<HTMLElement>('.mbox')!;
  const refit = vi.fn();
  grid.addEventListener('note-geometry-changed', refit);
  expect(box.classList.contains('fit')).toBe(true);
  const img = sizes(box.querySelector('img')!, w, h);
  img.dispatchEvent(new Event('load'));
  const drawn = {
    r: Number(box.style.getPropertyValue('--r')),
    w: box.style.getPropertyValue('--w'),
    fit: box.classList.contains('fit'),
    refits: refit.mock.calls.length,
  };
  disposeNoteImages(grid);
  return drawn;
};

it('gives a wide picture of unknown size its own shape once it arrives', () => {
  expect(arrive('strip', 1914, 592)).toEqual({ r: 3.2331, w: '1914px', fit: false, refits: 1 });
  expect(arrive('wide', 1600, 800)).toEqual({ r: 2, w: '1600px', fit: false, refits: 1 });
});

it('keeps a very long strip whole in the widest box', () => {
  expect(arrive('long', 4000, 200)).toEqual({ r: 8, w: '4000px', fit: true, refits: 1 });
});
