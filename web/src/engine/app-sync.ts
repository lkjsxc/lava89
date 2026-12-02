import type { SettingsStore } from '../shared/settings.ts';
import type { Engine } from './client-api.ts';
import type { createRecordSync } from './record-sync.ts';

export function bindSyncAccount(
  engine: Engine,
  settings: SettingsStore,
  coordinator: ReturnType<typeof createRecordSync>,
) {
  const update = (): void => {
    if (engine.accountState?.get().phase !== 'ready') {
      coordinator.session(engine.me(), false);
      return;
    }
    const active = engine.me();
    const account = engine.accounts.get().accounts.find((a) => a.author.pubkey === active);
    coordinator.session(
      active,
      settings.get().relaySync && account?.signer === 'local' && !account.locked,
    );
  };
  const off = [
    engine.accounts.subscribe(update),
    engine.accountState?.subscribe(update),
    settings.subscribe(update),
  ];
  update();
  return () => {
    off.forEach((stop) => stop?.());
    coordinator.dispose();
  };
}
