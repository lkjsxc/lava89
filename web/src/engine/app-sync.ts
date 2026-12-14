import type { SettingsStore } from '../shared/settings.ts';
import type { Engine } from './client-api.ts';
import type { SyncMode } from './client-sync.ts';
import type { createRecordSync } from './record-sync.ts';

export function bindSyncAccount(
  engine: Engine,
  settings: SettingsStore,
  coordinator: ReturnType<typeof createRecordSync>,
) {
  let previous = '';
  let epoch = 0;
  const update = (): void => {
    const ready = engine.accountState?.get().phase === 'ready';
    // The remembered account owns the local layout before the Worker verifies it.
    // Bind that local state now; only the ready phase can authorize relay work.
    const active = engine.me();
    const account = engine.accounts.get().accounts.find((a) => a.author.pubkey === active);
    const mode: SyncMode = !ready
      ? 'loading'
      : !active
        ? 'signed-out'
        : !settings.get().relaySync
          ? account?.signer === 'extension' && !account.locked
            ? 'extension-opt-out'
            : 'opt-out'
          : account?.locked
            ? 'locked'
            : account?.signer === 'local' || account?.signer === 'extension'
              ? account.signer
              : 'unsupported-signer';
    const key = `${active}:${mode}`;
    if (key === previous) return;
    previous = key;
    // Account and settings signals fire synchronously, before the WM transition finishes.
    // Stop the old account immediately; take the new baseline after those listeners finish.
    coordinator.suspend(active);
    const generation = ++epoch;
    queueMicrotask(() => {
      if (generation === epoch)
        coordinator.session(active, mode === 'local' || mode === 'extension', mode);
    });
  };
  const off = [
    engine.accounts.subscribe(update),
    engine.accountState?.subscribe(update),
    settings.subscribe(update),
  ];
  update();
  return () => {
    epoch++;
    off.forEach((stop) => stop?.());
    coordinator.dispose();
  };
}
