// A note's "…" menu: first the buttons its row is not showing, then what only the menu has.
import type { Action, MuteTarget, NoteRow } from '../engine/protocol.ts';
import { nappletSaveItem } from '../napplets/napplet-post.ts';
import { t } from '../shared/i18n.ts';
import type { MenuItem } from '../wm/menus.ts';
import { ability } from './can.ts';
import { mediaDeleteItem } from './media-delete.ts';
import { pinItems } from './note-pins.ts';
import { fullText } from './note-text.ts';
import { translateItems } from './note-translate.ts';
import { copy, saidName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentMenuItem, noteMoment } from './their-home.ts';

export function noteMenu(
  row: NoteRow,
  env: ViewEnv,
  anchor: HTMLElement,
  folded: readonly MenuItem[],
  act: (env: ViewEnv, make: (as: string) => Action) => Promise<boolean>,
): MenuItem[] {
  const can = ability(env.engine);
  const off = can !== 'ok';
  const bare = can === 'signed-out';
  const mute = (label: string, target: MuteTarget): MenuItem => ({
    label,
    off,
    run: () => void act(env, (as) => ({ a: 'mute', as, target, on: true })),
  });
  const moment = momentMenuItem(noteMoment(row), env);
  const own: MenuItem[] = [
    ...(row.napplet ? [nappletSaveItem(row.napplet, env)] : []),
    ...(moment ? [moment] : []),
    ...translateItems(row, env, anchor, Boolean(moment)),
    { label: t('menu.copyText'), run: () => void copy(env, fullText(row)), sep: Boolean(moment) },
    {
      label: t('menu.copyLink'),
      run: () => void copy(env, `${location.origin}${row.copyLink ?? `/n/${row.bech32}`}`),
    },
    // The event ID is inside the JSON, with "Copy JSON" (owner Post 196288: no separate "Copy event ID"). A row
    // without a 64-hex id has no signed event yet, so there is no JSON to open.
    ...(/^[0-9a-f]{64}$/.test(row.id)
      ? [{ label: t('menu.openJson'), run: () => env.open('event-json', { id: row.id }) }]
      : []),
    mute(t('menu.mutePerson', { name: saidName(row.author) }), {
      k: 'person',
      pubkey: row.author.pubkey,
    }),
    mute(t('menu.muteThread'), { k: 'thread', id: row.id }),
    ...(bare
      ? []
      : pinItems(row, env, (on) => act(env, (as) => ({ a: 'pin', as, id: row.id, on }))).map(
          (item) => ({ ...item, off }),
        )),
    ...(bare ? [] : [mediaDeleteItem(row, env)].filter((item) => item !== null)),
    ...(row.mine.own && !bare
      ? [
          {
            label: t('menu.delete'),
            danger: !off,
            off,
            run: () =>
              void act(env, (as) => ({ a: 'publish', as, what: { k: 'delete', id: row.id } })),
          },
        ]
      : []),
  ];
  const [first, ...rest] = own;
  return folded.length && first ? [...folded, { ...first, sep: true }, ...rest] : own;
}
