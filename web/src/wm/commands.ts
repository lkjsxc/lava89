// What the command field can do besides opening tabs: the current tile's own menu, the other workspaces, the theme
// and the other accounts. The tile's menu is the one source for tile commands (pane-menu.ts), so a new item there is
// a command too.
import type { Engine } from '../engine/client.ts';
import { both, t } from '../shared/i18n.ts';
import { keyCaps } from '../shared/keys.ts';
import { keyLabel } from '../shared/platform.ts';
import type { SettingsStore } from '../shared/settings.ts';
import { useAccount } from '../views/account-switch.ts';
import { plainName } from '../views/parts.ts';
import type { MenuItem } from './menus.ts';
import { SPACES } from './spaces.ts';

export type Command = {
  readonly title: string;
  readonly hint: string;
  /** The key that does the same. */
  readonly key?: string;
  /** Lower-case text the filter matches. */
  readonly search: string;
  run(): void;
};

/** `>` alone or before words asks for commands only (＞ from a Japanese keyboard too). */
export const commandText = (typed: string): string | undefined =>
  /^\s*[>＞]/.test(typed) ? typed.replace(/^\s*[>＞]/, '').trim() : undefined;

/** The current tile's menu and closing its front tab, as commands. What cannot be done now is left out. */
export function tileCommands(menu: readonly MenuItem[], closeTab: () => void): Command[] {
  const hint = t('commands.tile');
  return [
    ...menu
      .filter((item) => !item.disabled)
      .map(({ label, sub, key, run }) => ({
        title: label,
        hint: sub ?? hint,
        key,
        search: `${label} ${sub ?? ''} ${both('commands.tile')}`.toLowerCase(),
        run,
      })),
    {
      title: t('tab.close'),
      hint,
      key: keyCaps('tabClose')[0],
      search: both('tab.close'),
      run: closeTab,
    },
  ];
}

export function appCommands(o: {
  engine: Engine;
  settings: SettingsStore;
  layer: HTMLElement;
  workspace: number;
  pick(n: number): void;
}): Command[] {
  const accounts = o.engine.accounts.get();
  const theme = o.settings.get().theme;
  return [
    ...accounts.accounts
      .filter((x) => x.author.pubkey !== accounts.active)
      .map(({ author }) => {
        const name = plainName(author);
        return {
          title: t('account.use', { name }),
          hint: '',
          search: `${both('account.use')} ${both('view.account')} ${name}`.toLowerCase(),
          run: () => void useAccount(o.engine, o.layer, author.pubkey),
        };
      }),
    ...(['light', 'dark', 'system'] as const)
      .filter((value) => value !== theme)
      .map((value) => ({
        title: t('commands.theme', { theme: t(`opt.${value}`) }),
        hint: '',
        search: `${both('set.theme')} ${both('commands.theme')} ${both(`opt.${value}`)}`,
        run: () => o.settings.patch({ theme: value }),
      })),
    ...Array.from({ length: SPACES }, (_, i) => i + 1)
      .filter((n) => n !== o.workspace)
      .map((n) => ({
        title: t('space.title', { n }),
        hint: '',
        key: keyLabel(`Alt+Shift+${n}`),
        search: `${both('space.title')} ${n}`,
        run: () => o.pick(n),
      })),
  ];
}
