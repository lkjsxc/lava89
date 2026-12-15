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
