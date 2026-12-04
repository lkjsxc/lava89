// Pinning changes a public replaceable list. The Worker owns the cancel window for unpinning.
import { hasActionWindows } from '../engine/action-window-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { t } from '../shared/i18n.ts';
import type { MenuItem } from '../wm/menus.ts';
import { ability } from './can.ts';
import { confirmSheet } from './confirm-sheet.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function pinItems(
  row: NoteRow,
  env: ViewEnv,
  perform: (on: boolean) => Promise<boolean>,
): MenuItem[] {
  // The operation needs protocol 18 and an authored kind-1 note, matching the engine's authority check.
  if (
    (env.engine.info.get()?.version ?? 0) < 18 ||
    !row.mine.own ||
    row.eventKind !== undefined ||
    row.channel
  )
    return [];
  return [
    {
      label: t(row.mine.pinned ? 'act.unpin' : 'act.pin'),
      run: async () => {
        const account = env.engine.me();
        if (row.author.pubkey !== account) return;
        const on = !row.mine.pinned;
        // A mis-tap guard: the list is public, so the change is asked about first.
        // Not able to act (signed out, public key, locked): the press only says why, so nothing is asked.
        if (
          ability(env.engine) === 'ok' &&
          !(await confirmSheet(t(on ? 'pin.ask' : 'unpin.ask'), t(on ? 'act.pin' : 'act.unpin')))
        )
          return;
        if (env.engine.me() !== account) return;
        if (
          !(await perform(on)) ||
          env.engine.me() !== account ||
          (!on && hasActionWindows(env.engine))
        )
          return;
        toast(env.layer, t(on ? 'undo.pinned' : 'undo.unpinned'), () => {
          // An account switch must never redirect an old Undo to the new reader's list.
          if (env.engine.me() === account) void perform(!on);
        });
      },
    },
  ];
}
