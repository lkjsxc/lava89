// X's own frame in a post card: by itself near the reader, or after a press when the setting is off.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { externalPostFixtures } from '../src/engine/mock/fixtures-external-posts.ts';
import { postCard } from '../src/views/post-card.ts';
import { X_FRAME_WAIT, xFrameHeight, xPostId } from '../src/views/x-frame.ts';

const post = { ...externalPostFixtures.partial, url: 'https://x.com/aoi/status/124' };
const resize = (height: unknown) => ({
  'twttr.embed': { method: 'twttr.private.resize', params: [{ width: 305, height }] },
});
let releases: (() => void)[] = [];
const ORIGIN = 'https://platform.twitter.com';
/** The page's geometry, which the test page lacks: each card's width, and what is on, near and kept. */
let boxes: (() => void)[] = [];
let zones: { margin: string; tell: (near: boolean) => void }[] = [];
let width = 400;
const zone = (margin: string, near: boolean): void => {
  for (const z of zones) if (z.margin.startsWith(margin)) z.tell(near);
};
const reach = (): void => {
  zone('150%', true);
  vi.advanceTimersByTime(200);
};
const draw = (auto = true): HTMLElement => {
  const card = postCard(post, post.url, (r) => releases.push(r), auto);
  Object.defineProperty(card, 'offsetWidth', { get: () => width });
  Object.defineProperty(card, 'offsetHeight', {
    get: () => Number.parseInt(card.style.height, 10) || 100,
  });
  document.body.append(card);
  for (const box of boxes) box();
  return card;
};
const say = (card: HTMLElement, data: unknown, origin = ORIGIN, source?: Window): void => {
  const from = source ?? card.querySelector('iframe')?.contentWindow ?? null;
  dispatchEvent(new MessageEvent('message', { origin, source: from, data }));
};
const rendered = { 'twttr.embed': { method: 'twttr.private.rendered', params: [{}] } };
const press = (card: HTMLElement): void => card.querySelector<HTMLButtonElement>('.xshow')?.click();

beforeEach(() => {
  releases = [];
  boxes = [];
  zones = [];
  width = 400;
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly run: () => void) {}
      observe = () => boxes.push(this.run);
      disconnect = () => {
        boxes = boxes.filter((b) => b !== this.run);
      };
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly zone;
      constructor(run: (all: { isIntersecting: boolean }[]) => void, o: { rootMargin: string }) {
        this.zone = {
          margin: o.rootMargin,
          tell: (near: boolean) => run([{ isIntersecting: near }]),
        };
      }
      observe = () => zones.push(this.zone);
      disconnect = () => {
        zones = zones.filter((z) => z !== this.zone);
      };
    },
  );
});
afterEach(() => {
  for (const r of releases) r();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('takes only a post number from an X address', () => {
  expect(xPostId('https://x.com/aoi/status/124?s=20')).toBe('124');
  expect(xPostId('https://twitter.com/aoi/status/124/photo/1')).toBe('124');
  expect(xPostId('https://x.com/i/web/status/124')).toBe('124');
  expect(xPostId('https://x.com/aoi')).toBeNull();
  expect(xPostId('https://x.com.example/aoi/status/124')).toBeNull();
});

it('reads a height from the resize message and nothing else', () => {
  expect(xFrameHeight(resize(354.2))).toBe(355);
  expect(xFrameHeight(resize(1e9))).toBe(2400);
  for (const other of [null, 'x', {}, resize('9'), resize(-1), { 'twttr.embed': { method: 'a' } }])
    expect(xFrameHeight(other)).toBeNull();
});

it('loads near the reader without a press and keeps the words until X has drawn the post', () => {
  const card = draw();
  const room = card.style.height;
  expect(Number.parseInt(room, 10)).toBeGreaterThan(100);
  expect(card.querySelector('iframe')).toBeNull();
  reach();
  expect(new URL(card.querySelector('iframe')?.src ?? '').origin).toBe(ORIGIN);
  expect(card.classList.contains('xwait')).toBe(true);
  say(card, resize(355), 'https://example.com');
  say(card, resize(355), ORIGIN, window);
  say(card, resize(355));
  vi.advanceTimersByTime(600);
  expect(card.classList.contains('xdrawn')).toBe(false);
  say(card, rendered);
  vi.advanceTimersByTime(600);
  expect(card.classList.contains('xdrawn')).toBe(true);
  expect(card.style.height).toBe('357px');
});

it('changes no height under the eyes of the reader', () => {
  const card = draw();
  const room = card.style.height;
  zone('0px', true);
  reach();
  say(card, resize(900));
  say(card, rendered);
  expect(card.className).toContain('xdrawn');
  expect(card.className).toContain('xcut');
  expect(card.style.height).toBe(room);
  zone('0px', false);
  expect(card.style.height).toBe('902px');
  expect(card.className).not.toContain('xcut');
});

it('asks X for nothing when the reader flings past', () => {
  const card = draw();
  zone('150%', true);
  vi.advanceTimersByTime(50);
  zone('150%', false);
  vi.advanceTimersByTime(1000);
  expect(card.querySelector('iframe')).toBeNull();
});

it('gives up the frame far away and with its tab, and keeps the room', () => {
  const card = draw();
  reach();
  say(card, resize(700));
  say(card, rendered);
  vi.advanceTimersByTime(600);
  zone('400%', false);
  expect(card.querySelector('iframe')).toBeNull();
  expect(card.style.height).toBe('702px');
  reach();
  expect(card.querySelector('iframe')).not.toBeNull();
  width = 0;
  for (const box of boxes) box();
  expect(card.querySelector('iframe')).toBeNull();
  expect(zones).toHaveLength(0);
});

it('waits for the press when the setting is off', () => {
  const card = draw(false);
  reach();
  expect(card.querySelector('iframe')).toBeNull();
  expect(card.style.height).toBe('');
  press(card);
  say(card, resize(355));
  say(card, rendered);
  expect(card.style.height).toBe('357px');
});

it('keeps the words of a post X does not show, with the button', () => {
  const card = draw();
  reach();
  say(card, resize(76));
  vi.advanceTimersByTime(3000);
  expect(card.querySelector('iframe')).toBeNull();
  expect(card.querySelector('.xaway')?.textContent).toContain('X did not show the post.');
  expect(card.querySelector('.xshow')).not.toBeNull();
  expect(card.style.height).toBe('');
});

it('leaves other cards alone for a while when X cannot be reached, until the network is back', () => {
  draw();
  reach();
  vi.advanceTimersByTime(X_FRAME_WAIT);
  const next = draw();
  reach();
  expect(next.querySelector('iframe')).toBeNull();
  expect(next.style.height).toBe('');
  expect(next.querySelector('.xshow')).not.toBeNull();
  dispatchEvent(new Event('online'));
  const last = draw();
  reach();
  expect(last.querySelector('iframe')).not.toBeNull();
});

it('counts only time in sight before it says that X did not show the post', () => {
  const card = draw();
  reach();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(X_FRAME_WAIT * 5);
  expect(card.querySelector('iframe')).not.toBeNull();
  hidden.mockRestore();
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(X_FRAME_WAIT);
  expect(card.querySelector('iframe')).toBeNull();
  dispatchEvent(new Event('online'));
});

it('waits again for a frame that was moved in the page, and brings the words back if it stays empty', () => {
  const card = draw();
  reach();
  const frame = card.querySelector('iframe');
  frame?.dispatchEvent(new Event('load'));
  say(card, resize(355));
  say(card, rendered);
  vi.advanceTimersByTime(600);
  expect(card.className).toContain('xdrawn');
  frame?.dispatchEvent(new Event('load'));
  vi.advanceTimersByTime(X_FRAME_WAIT);
  expect(card.className).not.toContain('xdrawn');
  expect(card.querySelector('.xshow')).not.toBeNull();
  dispatchEvent(new Event('online'));
});

it('reserves room and takes the button away when it loads by itself after a rest', () => {
  draw();
  reach();
  vi.advanceTimersByTime(X_FRAME_WAIT);
  const card = draw();
  reach();
  expect(card.querySelector('.xshow')).not.toBeNull();
  dispatchEvent(new Event('online'));
  zone('150%', false);
  reach();
  expect(card.querySelector('iframe')).not.toBeNull();
  expect(card.querySelector('.xshow')).toBeNull();
  expect(card.style.height).not.toBe('');
});
