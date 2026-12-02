// The Settings switch for window-layout sync (docs/design.md "Settings"): on by default, and off and disabled with
// the reason when this account cannot sync. Eligibility and the user's stored preference are separate.
import type { SyncStatus } from '../engine/client-sync.ts';
import type { Account } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings.ts';
import type { Disposer } from '../shared/signal.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';
import { createSyncLine } from './settings-sync-status.ts';

/** Why this account cannot sync, or undefined when it can. */
export function syncWhy(
  active: string,
  account: Account | undefined,
  status?: SyncStatus,
): Key | undefined {
  if (!active || !account) return 'sync.off.signedout';
  if (account.signer === 'extension') {
    if (account.locked) return 'sync.off.locked';
    if (!status || status.account !== active || status.state !== 'unsupported-signer')
      return status ? undefined : 'sync.off.extension';
    return status.reason === 'signer-missing' ? 'sync.off.noextension' : 'sync.off.extension';
  }
  if (account.signer === 'remote') return 'sync.off.remote';
  if (account.signer !== 'local') return 'sync.off.readonly';
  return account.locked ? 'sync.off.locked' : undefined;
}

export function syncEntry(env: ViewEnv): { entry: Entry; dispose: Disposer } {
  const name = 'set.relaySync';
  const [group = '', title = ''] = t(name).split(': ');
  const box = h('input', {
    type: 'checkbox',
    'aria-label': title,
    onchange: () => env.settings.patch({ relaySync: box.checked }),
  });
  const reason = h('div', { class: 'muted ssub', role: 'status' });
  const line = createSyncLine(
    () => env.engine.sync?.retry(),
    () => {
      // The relay list is another entry of this page; a search may have hidden it.
      const page = node.parentElement;
      const search = page?.querySelector<HTMLInputElement>('input[type="search"]');
      if (search?.value) {
        search.value = '';
        search.dispatchEvent(new Event('input'));
      }
      const target = page?.querySelector<HTMLElement>('[data-entry="set.relayList"]');
      target?.scrollIntoView({ block: 'start' });
      target?.querySelector<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
    },
  );
  const reset = h(
    'button',
    {
      class: 'sreset',
      title: t('settings.resetHint'),
      onclick: () => env.settings.patch({ relaySync: DEFAULT_SETTINGS.relaySync }),
    },
    t('settings.reset'),
  );
  const node = frame(
    group,
    title,
    reset,
    h('label', { class: 'scheck' }, box, h('span', null, t(`${name}.d`))),
    reason,
    line.el,
  );
  node.dataset.entry = 'relaySync';
  const draw = (): void => {
    const active = env.engine.me();
    const status = env.engine.sync?.status.get();
    const why = syncWhy(
      active,
      env.engine.accounts.get().accounts.find((a) => a.author.pubkey === active),
      status,
    );
    box.disabled = !!why;
    box.checked = !why && env.settings.get().relaySync;
    reason.textContent = why ? t(why) : '';
    reason.hidden = !why;
    // No line while off or unavailable: the switch and the reason already say so.
    line.draw(status, active, !why && env.settings.get().relaySync);
  };
  // The time of "Synced 3m ago" moves on; a minute is its finest step.
  const tick = setInterval(() => line.ticking(env.engine.sync?.status.get()) && draw(), 30_000);
  const entry: Entry = {
    group,
    text: searchText(both(name), both(`${name}.d`), 'relaySync'),
    node,
    sync(s: Settings) {
      const changed = s.relaySync !== DEFAULT_SETTINGS.relaySync;
      node.classList.toggle('changed', changed);
      reset.hidden = !changed;
      draw();
      return changed;
    },
  };
  const off = [env.engine.accounts.subscribe(draw), env.engine.sync?.status.subscribe(draw)];
  return {
    entry,
    dispose: () => {
      clearInterval(tick);
      off.forEach((stop) => stop?.());
    },
  };
}
