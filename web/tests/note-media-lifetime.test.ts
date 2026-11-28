import { afterEach, expect, it, vi } from 'vitest';
import type { NoteRow, Quote } from '../src/engine/protocol.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { note } from './public-snapshots-support.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  document.body.replaceChildren();
  localStorage.clear();
});

function fixture(url: string, warning = false) {
  const f = vaultEnv();
  const env = { ...f.env, instance: `note-image-${crypto.randomUUID()}` };
  const queue = vi.fn();
  const rows = createRowList(f.el, env, false, undefined, queue);
  cleanup.push(() => rows.dispose(), f.dispose);
  const base = note();
  const author = { ...base.author, picture: undefined };
  const quote: Quote = {
    state: 'ok',
    id: 'quoted-image',
    author,
    at: base.at,
    segments: [],
    media: [{ type: 'image', url, w: 16, h: 16 }],
    ...(warning ? { cw: 'Quoted warning' } : {}),
  };
  const row: NoteRow = { ...base, author, quotes: [quote] };
  rows.draw([row]);
  return { ...f, rows, row, queue };
}

it.each(['replace', 'prune', 'dispose'])(
  'retires a CW-revealed direct quote image on row %s',
  (operation) => {
    const url = `https://images.test/direct-quote-${operation}.png`;
    const f = fixture(url, true);
    expect(f.el.querySelector('.quote .media img')).toBeNull();
    f.el.querySelector<HTMLButtonElement>('.quote .cw')!.click();
    const old = f.rows.node(f.row.key)!;
    const img = old.querySelector<HTMLImageElement>('.quote .media img')!;
    expect(img.getAttribute('src')).toBe(url);
    expect(f.queue).not.toHaveBeenCalled();
    if (operation === 'replace') f.rows.draw([{ ...f.row, quotes: [] }]);
    else if (operation === 'prune') f.rows.draw([]);
    else {
      f.el.remove(); // Closing a hidden tab already detached its view.
      f.rows.dispose();
      f.rows.dispose();
    }
    expect(img.hasAttribute('src')).toBe(false);
    expect(img.parentNode).toBeNull();
    img.dispatchEvent(new Event('load'));
    img.dispatchEvent(new Event('error'));
    expect(old.querySelector('.mbox.gone')).toBeNull();
  },
);

it('keeps a direct quote replacement joined before the old image releases', async () => {
  const url = 'https://images.test/direct-quote-replacement.png';
  const f = fixture(url);
  const old = f.rows.node(f.row.key)!;
  const first = old.querySelector<HTMLImageElement>('.quote .media img')!;
  const changed: NoteRow = { ...f.row, segments: [{ k: 'text', text: 'Changed body' }] };
  f.rows.draw([changed]);
  const next = f.rows.node(changed.key)!;
  const peer = next.querySelector<HTMLImageElement>('.quote .media img')!;
  expect(next).not.toBe(old);
  expect(old.contains(first)).toBe(false);
  expect(first.getAttribute('src')).toBe(url);
  expect(peer.hasAttribute('src')).toBe(false);
  f.rows.draw([changed]);
  expect(f.rows.node(changed.key)).toBe(next);
  expect(next.querySelector('.quote .media img')).toBe(peer);
  first.dispatchEvent(new Event('load'));
  expect(peer.getAttribute('src')).toBe(url);
  peer.dispatchEvent(new Event('load'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(first.parentNode).toBeNull();
  f.rows.dispose();
  expect(peer.hasAttribute('src')).toBe(false);
  expect(peer.parentNode).toBeNull();
});

it('retires a direct quote image when its outer content warning hides', () => {
  const url = 'https://images.test/direct-quote-hide.png';
  const f = fixture(url);
  f.rows.draw([{ ...f.row, cw: 'Outer warning' }]);
  f.el.querySelector<HTMLButtonElement>('.cw')!.click();
  const img = f.el.querySelector<HTMLImageElement>('.quote .media img')!;
  expect(img.getAttribute('src')).toBe(url);
  f.el.querySelector<HTMLButtonElement>('.cwline button')!.click();
  expect(f.el.querySelector('.quote')).toBeNull();
  expect(img.hasAttribute('src')).toBe(false);
  expect(img.parentNode).toBeNull();
});
