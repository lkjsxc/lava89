// The Settings switch for window-layout sync (docs/design.md "Settings"): on by default, and off and disabled with
// the reason when this account cannot sync. The engine syncs only with an unlocked key kept in this browser; for any
// other account nothing is read or written, whatever the stored setting says, so the switch shows off, not on.
import type { Account } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { both, type Key, t } from '../shared/i18n.ts';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings.ts';
import type { Disposer } from '../shared/signal.ts';
import type { ViewEnv } from './registry.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

/** Why this account cannot sync, or undefined when it can. */
export function syncWhy(active: string, account: Account | undefined): Key | undefined {
  if (!active || !account) return 'sync.off.signedout';
  if (account.signer === 'extension') return 'sync.off.extension';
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
  );
  node.dataset.entry = 'relaySync';
  const draw = (): void => {
    const active = env.engine.me();
    const why = syncWhy(
      active,
      env.engine.accounts.get().accounts.find((a) => a.author.pubkey === active),
    );
    box.disabled = !!why;
    if (document.activeElement !== box) box.checked = !why && env.settings.get().relaySync;
    reason.textContent = why ? t(why) : '';
    reason.hidden = !why;
  };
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
  const off = env.engine.accounts.subscribe(draw);
  return { entry, dispose: off };
}
