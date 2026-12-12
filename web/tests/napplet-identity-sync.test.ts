import { afterEach, expect, it, vi } from 'vitest';
import type { createRecordSync } from '../src/engine/record-sync.ts';
import {
  nappletTabTarget,
  savedNappletTabTarget,
  settleNappletTab,
  watchNappletTabTarget,
} from '../src/napplets/napplet-tab-target.ts';
import { layoutKey } from '../src/shared/layout-store.ts';
import { kv } from '../src/shared/storage.ts';
import { parseLayout } from '../src/wm/layout-parse.ts';
import { createWmStore } from '../src/wm/store.ts';
import { registerWmSync } from '../src/wm/sync.ts';

const ref = 'naddr1qqqqqqqq';
const event = 'nevent1qqqqqqqq';
const dailyNote =
  'naddr1qq9xgctfd3uj6mn0w3jsyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusrvywva';
const timerRef =
  'naddr1qqzhg6tdv4eqyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusq82u68';
const timerAddress = '35129:a2c653944a1d07ebb161f690c1463f3605fbe29f354b7024a93d06d867c5bb84:timer';
const layout = {
  type: 'pane',
  id: 'first',
  tabs: ['napplet', 'napplet~2', 'applet~3', 'napplet~2:say', 'compose'],
  active: 'napplet',
};
const other = { ...layout, id: 'other', tabs: ['napplet'] };
const slots = (first: unknown, second: unknown = null) => [first, second, ...Array(7).fill(null)];
const legacy = { version: 1, layouts: slots(layout, other) };

type Register = ReturnType<typeof createRecordSync>['register'];
function fixture() {
  const register = vi.fn<Register>().mockReturnValue(vi.fn());
  const store = createWmStore('wide');
  const off = registerWmSync({ register }, store, 'wide');
  dispose = () => {
    off();
    store.dispose();
  };
  const [, binding] = register.mock.calls[0]!;
  return { binding, store, notify: register.mock.results[0]?.value };
}

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  localStorage.clear();
});

it('projects only bundled IDs and public reference shapes', () => {
  expect(nappletTabTarget({ id: 'clock', ref, title: 'local' })).toEqual({ id: 'clock' });
  expect(nappletTabTarget({ id: 'old-applet', ref: event, draft: 'local' })).toEqual({
    ref: event,
  });
  expect(nappletTabTarget({ ref: event.toUpperCase() })).toEqual({ ref: event.toUpperCase() });
  for (const value of [null, { id: 'retired' }, { ref: 'nsec1qqqqqqqq' }, { ref: 'naddr1qQqqqq' }])
    expect(nappletTabTarget(value)).toBeUndefined();
});

it('adds only identities of included tabs, keyed separately for each workspace', () => {
  const { binding, store } = fixture();
  store.apply(layoutKey('main'), layout);
  store.apply(layoutKey('main', 2), other);
  kv.set('view:main1:napplet', { id: 'clock', ref, title: 'local text', secrets: 'local' });
  kv.set('view:main1:napplet~2', { ref: event, layoutTarget: { ref } });
  kv.set('view:main1:applet~3', { id: 'retired' });
  kv.set('view:main1:napplet~2:say', { ref });
  kv.set('view:main1:compose', { ref, text: 'local draft' });
  kv.set('view:main1:napplet~closed', { ref });
  kv.set('view:main2:napplet', { ref: event });
  const record = binding.snapshot() as typeof legacy;
  expect(record).toEqual({
    ...legacy,
    presentation: 'local',
    napplets: slots(
      { napplet: { id: 'clock' }, 'napplet~2': { ref } },
      { napplet: { ref: event } },
    ),
  });
  expect(record.layouts.map((tree) => (tree ? parseLayout(tree) : tree))).toEqual(legacy.layouts);
});

it('adopts targets without changing local-only fields or queuing an edit, and reads legacy records', () => {
  const { binding, store, notify } = fixture();
  const local = { id: 'clock', title: 'cached title', scroll: { self: 7 }, extra: 'keep' };
  kv.set('view:main1:napplet', local);
  const refresh = vi.fn();
  const off = watchNappletTabTarget('main1:napplet', refresh);
  try {
    expect(binding.apply(legacy)).toBe(true);
    expect(kv.get('view:main1:napplet')).toEqual(local);
    const remote = {
      ...legacy,
      napplets: slots({
        napplet: { ref, title: 'ignored' },
        'napplet~2': { ref: 'bad' },
        'applet~3': { id: 'daily-note' },
        'napplet~2:say': { ref },
        'napplet~closed': { ref },
        compose: { ref },
      }),
    };
    expect(binding.apply(remote)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(store.get(layoutKey('main'))).toEqual(layout);
    const { id: _, ...rest } = local;
    expect(kv.get('view:main1:napplet')).toEqual({ ...rest, ref, layoutTarget: { ref } });
    // Daily note left lava89's bundle (owner, 2026-12-12) and continues from its published address.
    expect(kv.get('view:main1:applet~3')).toEqual({
      ref: dailyNote,
      layoutTarget: { ref: dailyNote },
    });
    for (const tab of ['napplet~2', 'napplet~2:say', 'napplet~closed', 'compose'])
      expect(kv.get(`view:main1:${tab}`)).toBeUndefined();
    expect(binding.apply(remote)).toBe(true);
    expect(binding.apply(legacy)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  } finally {
    off();
  }
});

it('keeps a valid target when repairing repeated instances', () => {
  const { binding } = fixture();
  const napplets = slots({ napplet: { id: 'clock' } });
  const broken = { ...layout, tabs: [...layout.tabs, 'napplet'] };
  expect(binding.repair?.({ ...legacy, layouts: slots(broken, other), napplets })).toEqual({
    ...legacy,
    presentation: 'local',
    napplets,
  });
});

it('repairs a saved Relays tab into All relays without taking the ordinary Stats slot', () => {
  const { binding, store } = fixture();
  const saved = {
    type: 'pane',
    id: 'kept',
    tabs: ['stats', 'relays', 'relays~2'],
    active: 'relays',
  };
  const restored = {
    ...saved,
    tabs: ['stats', 'stats~relays', 'stats~relays~2'],
    active: 'stats~relays',
  };
  // The selected tab is device-local, so the shared record and a fresh device keep the first tab.
  const shared = { ...restored, active: 'stats' };
  const record = { version: 1, layouts: slots(saved) };
  const repaired = { version: 1, presentation: 'local', layouts: slots(shared) };
  expect(binding.repair?.(record)).toEqual(repaired);
  expect(binding.repair?.(repaired)).toBeUndefined();
  expect(binding.apply(record)).toBe(true);
  expect(store.get(layoutKey('main'))).toEqual(shared);
});

it('opens Clock for a saved Timer tab and published addresses for the other retired napplets', () => {
  expect(nappletTabTarget({ ref: timerRef })).toEqual({ id: 'clock' });
  expect(nappletTabTarget({ ref: timerRef.toUpperCase() })).toEqual({ id: 'clock' });
  expect(nappletTabTarget({ id: 'tag-board' })?.ref).toMatch(/^naddr1qqyhgct8943x7ctjvsp/);
  expect(nappletTabTarget({ id: 'rain-pond' })).toBeUndefined();
  // A Timer link with relay hints resolves through the address the tab saved after loading.
  const hinted = {
    ref: 'naddr1qqzhg6tdv4eqzrthwden5te0',
    layoutTarget: { ref: 'naddr1qqzhg6tdv4eqzrthwden5te0' },
  };
  expect(savedNappletTabTarget({ ...hinted, address: timerAddress })).toEqual({ id: 'clock' });
  kv.set('view:main1:napplet~4', {
    ...hinted,
    address: timerAddress,
    title: 'Timer',
    scroll: { self: 2 },
  });
  settleNappletTab('main1:napplet~4');
  expect(kv.get('view:main1:napplet~4')).toEqual({
    id: 'clock',
    scroll: { self: 2 },
    layoutTarget: { id: 'clock' },
  });
  kv.set('view:main1:napplet~5', { id: 'clock', layoutTarget: { id: 'clock' }, title: 'Clock' });
  settleNappletTab('main1:napplet~5');
  expect(kv.get('view:main1:napplet~5')).toEqual({
    id: 'clock',
    layoutTarget: { id: 'clock' },
    title: 'Clock',
  });
});
