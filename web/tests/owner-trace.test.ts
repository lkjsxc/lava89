import { expect, it, vi } from 'vitest';
import { centred } from '../src/views/feed-scrub.ts';
import { drawLabel } from '../src/views/time-draw.ts';

it('keeps the same text node and visibility through time-rail movement within a minute', () => {
  const label = document.createElement('div');
  label.hidden = true;
  Object.defineProperty(label, 'offsetHeight', { value: 20 });
  const observer = new MutationObserver(() => {});
  observer.observe(label, { attributes: true, childList: true });
  drawLabel(label, '2026/12/04 10:00', 30, 200);
  const text = label.firstChild;
  observer.takeRecords();
  for (let y = 31; y < 60; y++) drawLabel(label, '2026/12/04 10:00', y, 200);
  expect(label.firstChild).toBe(text);
  expect(label.hidden).toBe(false);
  expect(label.style.top).toBe('59px');
  expect(
    observer.takeRecords().filter((r) => r.type === 'childList' || r.attributeName === 'hidden'),
  ).toEqual([]);
  drawLabel(label, '2026/12/04 10:01', 100, 200);
  expect(label.textContent).toBe('2026/12/04 10:01');
  expect(label.firstChild).not.toBe(text);
  drawLabel(label, '', 100, 200);
  expect(label.hidden).toBe(true);
  observer.takeRecords();
  drawLabel(label, '', 100, 200);
  expect(observer.takeRecords()).toEqual([]);
  drawLabel(label, '2026/12/04 10:01', 0, 200);
  expect(label.hidden).toBe(false);
  expect(label.style.top).toBe('14px');
  observer.disconnect();
});

it('reads the label height once and retains edge clamping', () => {
  const label = document.createElement('div');
  const height = vi.fn(() => 20);
  Object.defineProperty(label, 'offsetHeight', { get: height });
  expect(centred(label, 1000, 200)).toBe(186);
  expect(height).toHaveBeenCalledTimes(1);
  expect(centred(label, -1000, 200)).toBe(14);
  expect(height).toHaveBeenCalledTimes(2);
});
