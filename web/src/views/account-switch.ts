// Which account is in use is said in words whenever it changes (owner Post 258300: after a switch it was unclear who
// was active). The bar's face is small and the workspace follows the account's own synced layout, so a switch could
// look like tabs vanishing. One toast, from the engine's own Accounts snapshot, whatever changed it: the bar's menu,
// the Accounts tab, a sign-in, a removal, or another browser tab of lava89.
import type { Engine } from '../engine/client.ts';
import { type Key, t } from '../shared/i18n.ts';
import { plainName, toast } from './parts.ts';

export function watchActiveAccount(
  engine: Pick<Engine, 'accounts' | 'accountState'>,
  layer: HTMLElement,
): () => void {
  let last = engine.accounts.get().active ?? '';
  return engine.accounts.subscribe((a) => {
    const next = a.active ?? '';
    if (next === last) return;
    const was = last;
    last = next;
    // While the engine is still loading, the remembered account is being confirmed, not changed by anyone.
    if (!next || (engine.accountState && engine.accountState.get().phase !== 'ready')) return;
    const me = a.accounts.find((x) => x.author.pubkey === next);
    if (me)
      toast(layer, t(was ? 'account.now' : 'account.signedIn', { name: plainName(me.author) }));
  });
}

/** Switches to `pubkey`; a refusal is said, never dropped (the toast above confirms success). */
export async function useAccount(
  engine: Pick<Engine, 'act'>,
  layer: HTMLElement,
  pubkey: string,
): Promise<void> {
  const r = await engine.act({ a: 'account.use', pubkey });
  if (!r.ok && r.error?.code !== 'account-replacement')
    toast(layer, t(`error.${r.error?.code ?? 'internal'}` as Key));
}
