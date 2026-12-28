// One field for tabs, views and commands (owner Posts 437314 and 437356): what it lists, and the button that opens it.
import { afterEach, expect, it, vi } from 'vitest';
import { setLang, t } from '../src/shared/i18n.ts';
import { appCommands, commandText, tileCommands } from '../src/wm/commands.ts';
import { closeTabSearch, openTabSearch, type TabFinder, tabHits } from '../src/wm/tab-search.ts';
import { account, vaultEnv } from './vault-ui-fixture.ts';

afterEach(() => {
  closeTabSearch();
  setLang('en');
  document.body.replaceChildren();
});

const fold = vi.fn();
const menu = [
  { label: 'Collapse tile', key: 'Alt+C', run: fold },
  { label: 'Reopen closed tab', run: vi.fn(), disabled: true },
];
const api = (extra: Partial<TabFinder> = {}): TabFinder => ({
  anchor: () => document.body,
  tabs: () => [{ tab: 'home', title: 'Home', here: true }],
  show: vi.fn(),
  open: vi.fn(),
  front: () => undefined,
  commands: () => tileCommands(menu, vi.fn()),
  newTab: vi.fn(),
  ...extra,
});
const titles = (typed: string, x = api()) => tabHits(x, typed).map((hit) => hit.title);

it('reads > and ＞ as commands only', () => {
  expect(['>', ' > fold', '＞閉じる', 'a > b', ''].map(commandText)).toEqual([
    '',
    'fold',
    '閉じる',
    undefined,
    undefined,
  ]);
});

it('lists no command until something is typed, and ends with the New tab page', () => {
  const all = titles('');
  expect(all).not.toContain('Collapse tile');
  expect(all.at(-1)).toBe(t('commands.all'));
  expect(titles('collapse')).toContain('Collapse tile');
  expect(titles('collapse')).not.toContain(t('commands.all'));
});

it('lists only what can be done now after >', () => {
  expect(titles('>')).toEqual(['Collapse tile', 'Close tab']);
  expect(titles('> 閉じる')).toEqual(['Close tab']);
  tabHits(api(), '>coll')[0]?.go();
  expect(fold).toHaveBeenCalledOnce();
});

it('offers the other accounts, themes and workspaces, never the ones in use', () => {
  const x = vaultEnv({});
  const other = account({});
  x.accounts.set({ active: 'someone', accounts: [other] });
  const pick = vi.fn();
  x.env.settings.patch({ theme: 'dark' });
  const list = appCommands({
    engine: x.env.engine,
    settings: x.env.settings,
    layer: x.env.layer,
    workspace: 2,
    pick,
  });
  const names = list.map((c) => c.title);
  expect(names).toContain('Theme: Light');
  expect(names).not.toContain('Theme: Dark');
  expect(names).not.toContain('Workspace 2');
  expect(names[0]).toMatch(/^Switch to /);
  list.find((c) => c.title === 'Workspace 7')?.run();
  expect(pick).toHaveBeenCalledWith(7);
  list.find((c) => c.title === 'Theme: Light')?.run();
  expect(x.env.settings.get().theme).toBe('light');
  x.dispose();
});

it('the sign beside the field turns commands only on and off and keeps the words', () => {
  const layer = document.body.appendChild(document.createElement('div'));
  openTabSearch(layer, api());
  const field = layer.querySelector<HTMLInputElement>('.tsearch input')!;
  const only = layer.querySelector<HTMLButtonElement>('.tcommands')!;
  field.value = 'close';
  only.click();
  expect(field.value).toBe('>close');
  expect(only.getAttribute('aria-pressed')).toBe('true');
  expect([...layer.querySelectorAll('.titem .clip:first-child')].map((x) => x.textContent)).toEqual(
    ['Close tab'],
  );
  only.click();
  expect(field.value).toBe('close');
  expect(only.getAttribute('aria-pressed')).toBe('false');
});
