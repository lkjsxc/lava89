import { afterEach, expect, it, vi } from 'vitest';
import { scene } from './tap-guard-scene.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('lets a press go that lands on a control the rows just moved under the finger', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized(); // first look: everything noted where it is
    s.tops.b = 140; // row a grew (a reaction): row b and its button moved down
    s.resized();
    s.tap(s.rows[1]?.button as Element);
    s.tap(s.rows[0]?.button as Element); // row a's own button stayed put
    expect(s.clicks).toEqual(['a']);
    vi.advanceTimersByTime(450); // a moment later the same press works
    s.tap(s.rows[1]?.button as Element);
    expect(s.clicks).toEqual(['a', 'b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('never counts the reader scrolling as a move', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    Object.defineProperty(s.view, 'scrollTop', { value: 200, configurable: true });
    s.tops.a = -200;
    s.tops.b = -100;
    s.view.dispatchEvent(new Event('scroll'));
    s.resized(); // rows load below while the list moves
    s.tap(s.rows[1]?.button as Element);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('never counts a scroll whose event has not come yet as a move', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    Object.defineProperty(s.view, 'scrollTop', { value: 120, configurable: true });
    s.tops.a = -120;
    s.tops.b = -20;
    s.resized(); // a row grows before the scroll event is dispatched
    s.tap(s.rows[1]!.button);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('uses the resized tile as the baseline for the next tap', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.setWidth(330);
    s.tops.b = 140;
    s.resized();
    s.tap(s.rows[1]!.button);
    vi.advanceTimersByTime(600); // past the reader's own press
    s.tops.b = 180;
    s.resized();
    s.tap(s.rows[1]!.button);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets the reader press a moved control after scrolling to its new place', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.tops.b = 140;
    s.resized();
    Object.defineProperty(s.view, 'scrollTop', { value: 25 });
    s.tops.a = -25;
    s.tops.b = 115;
    s.view.dispatchEvent(new Event('scroll'));
    s.tap(s.rows[1]?.button as Element);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

// Post 234032: a mouse cursor stays where the reader aimed, so a row pushed under it is guarded for about 0.25s.
it('holds a mouse click on a moved control for 250ms, then lets it through', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.rest(); // the cursor rests where the reader aimed
    s.tops.b = 140;
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse');
    s.tap(s.rows[0]!.button, 'mouse'); // what stayed put works at once
    vi.advanceTimersByTime(200);
    s.tap(s.rows[1]!.button, 'pen');
    expect(s.clicks).toEqual(['a']);
    vi.advanceTimersByTime(60); // 260ms after the move
    s.tap(s.rows[1]!.button, 'mouse');
    expect(s.clicks).toEqual(['a', 'b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets a press through when the move left the same control under the pointer', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.rest(175);
    s.tops.b = 110; // b's button: 160-188 before, 170-198 now
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse', 175); // on it before and after
    vi.advanceTimersByTime(600); // past the reader's own press
    s.rest(205);
    s.tops.b = 130; // 170-198 before, 190-218 now
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse', 205); // only on it now
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('takes a move that follows the reader’s own press as theirs', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.rest();
    s.tap(s.rows[0]!.button, 'mouse'); // opens something in row a
    vi.advanceTimersByTime(30);
    s.tops.b = 180; // row a grew: b moved
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse');
    vi.advanceTimersByTime(600);
    s.tops.b = 260; // a move nobody asked for
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse');
    expect(s.clicks).toEqual(['a', 'b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets a mouse press through once the cursor has travelled since the move or was off the tile', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.rest(400); // resting elsewhere
    s.tops.b = 140;
    s.resized();
    s.tap(s.rows[1]!.button, 'mouse', 210); // came to b's button in its new place
    vi.advanceTimersByTime(600); // past the reader's own press
    s.rest(235); // where b's button will come, then over another tile or a picker, unseen by the list
    s.rest(235, 1000, document.body);
    s.tops.b = 170; // b's button: 200-228 before, 230-258 now
    s.resized();
    s.rest(235); // back to the very spot, aimed at the new place
    s.tap(s.rows[1]!.button, 'mouse', 235);
    expect(s.clicks).toEqual(['b', 'b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('lets a key or an assistive click through: it names its target', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.resized();
    s.tops.b = 140;
    s.resized();
    s.key(s.rows[1]!.button);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('keeps the inline reply form usable when the notes move', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    s.rows[1]!.row.className = 'tsay compose';
    s.resized();
    s.tops.a = 40;
    s.tops.b = 140;
    s.resized();
    s.tap(s.rows[0]!.button);
    s.tap(s.rows[1]!.button);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});

it('leaves alone a press on rows that came into a list where nothing moved', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const s = scene();
  try {
    const [a, b] = s.rows;
    a?.row.remove();
    b?.row.remove();
    s.resized(); // the list is empty
    s.view.querySelector('div')?.append(a?.row as Element, b?.row as Element);
    s.resized(); // the first rows arrive
    s.tap(b?.button as Element);
    expect(s.clicks).toEqual(['b']);
  } finally {
    s.off();
    s.view.remove();
  }
});
