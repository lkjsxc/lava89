// The notices that stand over the workspace whatever tab is open.
import type { Engine } from '../engine/client.ts';
import type { Host } from '../wm/host.ts';
import { watchActiveAccount } from './account-switch.ts';
import { mountActionWindows } from './action-window.ts';
import { watchFollowDrop } from './follow-drop.ts';

export const mountNotices = (
  host: Host,
  engine: Engine,
  openCare: () => void,
): readonly (() => void)[] => [
  mountActionWindows(host, engine),
  watchActiveAccount(engine, host.layer),
  watchFollowDrop(engine, host.layer, openCare),
];
