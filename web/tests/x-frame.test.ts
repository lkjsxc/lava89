// "Load the post from X": X's own frame, only after a press.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { externalPostFixtures } from '../src/engine/mock/fixtures-external-posts.ts';
import { postCard } from '../src/views/post-card.ts';
import { closeXFrames, X_FRAME_WAIT, xFrameHeight, xPostId } from '../src/views/x-frame.ts';

const post = { ...externalPostFixtures.partial, url: 'https://x.com/aoi/status/124' };
const resize = (height: unknown) => ({
  'twttr.embed': { method: 'twttr.private.resize', params: [{ width: 305, height }] },
});
let releases: (() => void)[] = [];
const draw = (): HTMLElement => {
  const card = postCard(post, post.url, (r) => releases.push(r));
  document.body.append(card);
  return card;
};
const press = (card: HTMLElement): void => card.querySelector<HTMLButtonElement>('.xshow')?.click();

beforeEach(() => {
  releases = [];
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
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

it('loads the frame only after the press, and listens to that frame alone', () => {
  const card = draw();
  expect(card.querySelector('iframe')).toBeNull();
  press(card);
  const frame = card.querySelector('iframe');
  expect(new URL(frame?.src ?? '').origin).toBe('https://platform.twitter.com');
  expect(card.querySelector<HTMLElement>('.xtext')?.hidden).toBe(true);
  const say = (origin: string, source: Window | null | undefined) =>
    dispatchEvent(
      new MessageEvent('message', { origin, source: source ?? null, data: resize(355) }),
    );
  say('https://example.com', frame?.contentWindow);
  say('https://platform.twitter.com', window);
  expect(frame?.style.height).toBe('');
  say('https://platform.twitter.com', frame?.contentWindow);
  expect(frame?.style.height).toBe('355px');
  vi.advanceTimersByTime(X_FRAME_WAIT * 2);
  expect(card.querySelector('iframe')).toBe(frame);
});

it('brings the words back and says so when X shows nothing', () => {
  const card = draw();
  const before = card.querySelector('.xaway')?.textContent;
  press(card);
  vi.advanceTimersByTime(X_FRAME_WAIT);
  expect(card.querySelector('iframe')).toBeNull();
  expect(card.querySelector<HTMLElement>('.xtext')?.hidden).toBe(false);
  expect(card.querySelector('.xaway')?.textContent).not.toBe(before);
  expect(card.querySelector('.xshow')).not.toBeNull();
});

it('leaves the focus with a reader who has moved on when X shows nothing', () => {
  const card = draw();
  const reply = document.body.appendChild(document.createElement('textarea'));
  press(card);
  reply.focus();
  vi.advanceTimersByTime(X_FRAME_WAIT);
  expect(document.activeElement).toBe(reply);
  press(card);
  vi.advanceTimersByTime(X_FRAME_WAIT);
  expect(document.activeElement).toBe(card.querySelector('.xshow'));
});

it('closes the frame of a view that leaves the page, so coming back asks X for nothing', () => {
  const card = draw();
  const before = card.querySelector('.xaway')?.textContent;
  press(card);
  closeXFrames(document.body);
  expect(card.querySelector('iframe')).toBeNull();
  expect(card.querySelector<HTMLElement>('.xtext')?.hidden).toBe(false);
  expect(card.querySelector('.xaway')?.textContent).toBe(before);
});
