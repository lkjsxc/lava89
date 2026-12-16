import { expect, it, vi } from 'vitest';
import { month, setup } from './time-rail-fixture.ts';

const counted = (older: boolean) => ({
  supported: true,
  months: [{ at: month, count: 3 }],
  positions: [0, 1, 2].map((offset) => ({ key: `n${offset}`, month, offset })),
  newest: month,
  oldest: month,
  older,
});

// smoke-time-rail 'drag to oldest year': pressed while relays might hold more, the drag reached the open edge, and
// the history closed before the release. The release went to the last place the drag passed, not the oldest row.
it('lands a drag held to the open edge on the oldest row when that edge closes before release', () => {
  const older = vi.fn(() => true);
  const x = setup(counted(true), { version: 31, older });
  x.pointer(x.track, 'pointerdown', 30);
  x.pointer(x.track, 'pointermove', 120);
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n1', off: 0 });
  x.pointer(x.track, 'pointermove', 200);
  x.rail.timeline(counted(false));
  x.pointer(x.track, 'pointerup', 200);
  expect(older).not.toHaveBeenCalled();
  expect(x.set.mock.lastCall?.[0]).toEqual({ key: 'n2', off: 0 });
});

it('still asks for older history when the edge is open at release', () => {
  const older = vi.fn(() => true);
  const x = setup(counted(true), { version: 31, older });
  x.pointer(x.track, 'pointerdown', 30);
  x.pointer(x.track, 'pointermove', 200);
  x.pointer(x.track, 'pointerup', 200);
  expect(older).toHaveBeenCalledTimes(1);
});

// Post 233956: while the older page loaded, a line stayed across the open end after the press. The pending row in
// the flow says it loads; the rail keeps only the pointer's own line.
it.each(['touch', 'mouse'])(
  'leaves no line on the rail after a %s edge press while older posts load',
  (type) => {
    const older = vi.fn(() => true);
    const x = setup(counted(true), { version: 31, older });
    const line = x.el.querySelector<HTMLElement>('.time-hover')!;
    x.pointer(x.track, 'pointerdown', 30, type);
    x.pointer(x.track, 'pointermove', 200, type);
    x.pointer(x.track, 'pointerup', 200, type);
    x.track.dispatchEvent(new PointerEvent('pointerleave'));
    expect(older).toHaveBeenCalledTimes(1);
    for (const wait of [16, 2000]) {
      vi.advanceTimersByTime(wait);
      expect(line.hidden).toBe(true);
    }
  },
);
