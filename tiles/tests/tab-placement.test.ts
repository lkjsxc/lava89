import { insertAt, previewRect, zoneAt } from 'lava89-tiles';
import { expect, it } from 'vitest';

it('drop zones and strip insertion', () => {
  const r = { left: 0, top: 0, width: 400, height: 400 };
  expect(zoneAt(r, 390, 200)).toBe('right');
  expect(zoneAt(r, 200, 200)).toBe('center');
  expect(previewRect(r, 'right')).toEqual([200, 0, 200, 400]);
  const tabs = [
    { left: 0, width: 100, right: 100 },
    { left: 100, width: 100, right: 200 },
  ];
  expect(insertAt(tabs, 120)).toEqual([1, 100]);
});
