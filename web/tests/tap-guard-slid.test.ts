// Post 234231: a press that begins before the rows move and ends after them.
import { afterEach, expect, it, vi } from 'vitest';
import { scene } from './tap-guard-scene.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('drops a press whose control slid away before it ended on another', () => {
  const s = scene();
  try {
    s.resized();
    s.down(s.rows[0]!.button); // a finger on row a's heart
    s.tops.a = 100; // a note came in above: a and b moved down under the finger
    s.tops.b = 200;
    s.resized();
    s.up(s.rows[1]!.button); // the browser sends the click to what is under the finger now
    s.down(s.rows[0]!.button, 'mouse');
    s.tops.a = 300;
    s.resized();
    s.up(s.view); // a mouse's click goes to what both ends share
    expect(s.clicks).toEqual([]);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets a press through when it ends on what it began on, or nothing moved', () => {
  const s = scene();
  try {
    s.resized();
    s.down(s.rows[0]!.button);
    s.tops.a = 20; // a small move: the same heart is still under the finger
    s.tops.b = 120;
    s.resized();
    s.up(s.rows[0]!.button);
    s.down(s.rows[0]!.row); // a finger beside the heart, taken as the heart: nothing moved
    s.up(s.rows[0]!.button);
    expect(s.clicks).toEqual(['a', 'a']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets a key click through after a press the rows slid under', () => {
  const s = scene();
  try {
    s.resized();
    s.down(s.rows[0]!.button);
    s.tops.a = 100;
    s.tops.b = 200;
    s.resized();
    s.key(s.rows[1]!.button);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});
