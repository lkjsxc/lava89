import { hasActionWindows } from '../engine/action-window-types.ts';
import type { EmojiChange, Row } from '../engine/protocol.ts';
import { t } from '../shared/i18n.ts';
import { UNDO_MS } from '../shared/undo.ts';
import { type EmojiEnv, editEmoji, emojiEditState } from './emoji-edit.ts';
import { toast } from './parts.ts';

type Removal = { change: EmojiChange; absent: boolean; dismiss(): void };
// The Settings and Mine tabs share the toast layer and the engine's three live Undo slots.
const waiting = new WeakMap<EmojiEnv['engine'], Set<Removal>>();

export function createEmojiRemoval(env: EmojiEnv) {
  let account = env.engine.me();
  let rows: readonly Row[] = [];
  let disposed = false;
  let pending: Removal | undefined; // One in-flight removal can later succeed through Retry.
  const undos = new Set<Removal>();
  let queue = waiting.get(env.engine);
  if (!queue) waiting.set(env.engine, (queue = new Set()));
  const sharedUndos = queue;
  const has = (change: EmojiChange): boolean =>
    rows.some((row) =>
      change.type === 'set'
        ? row.kind === 'emojiSet' && row.address === change.reference
        : row.kind === 'emoji' && row.code === change.code && row.url === change.url,
    );
  const clear = (): void => {
    pending?.dismiss();
    for (const undo of undos) undo.dismiss();
    rows = [];
  };
  const syncAccount = (): void => {
    const next = env.engine.me();
    if (next === account) return;
    clear();
    account = next;
  };
  const offAccount = env.engine.accounts.subscribe(syncAccount);

  return {
    observe(next: readonly Row[], loaded: boolean): void {
      if (disposed) return;
      syncAccount();
      rows = next;
      if (!loaded) return;
      for (const removal of pending ? [...undos, pending] : undos) {
        if (!has(removal.change)) removal.absent = true;
        // A pre-removal snapshot may race Saved; only an observed return invalidates Undo.
        else if (removal.absent) removal.dismiss();
      }
    },
    remove(change: EmojiChange, what: string): void {
      syncAccount();
      if (disposed || !has(change)) return;
      if (hasActionWindows(env.engine)) {
        void editEmoji(env, change, false);
        return;
      }
      const as = account;
      const status = emojiEditState(env.engine).status.get();
      if (status.account === as && ['signing', 'sending'].includes(status.phase)) return;
      pending?.dismiss();
      let live = true;
      let dismissToast: (() => void) | undefined;
      let expires: ReturnType<typeof setTimeout> | undefined;
      const removal: Removal = {
        change,
        absent: false,
        dismiss() {
          if (!live) return;
          live = false;
          clearTimeout(expires);
          dismissToast?.();
          undos.delete(removal);
          sharedUndos.delete(removal);
          if (pending === removal) pending = undefined;
        },
      };
      pending = removal;
      void editEmoji(env, change, false, () => {
        if (!live || env.engine.me() !== as) return removal.dismiss();
        if (pending === removal) pending = undefined;
        undos.add(removal);
        sharedUndos.add(removal);
        dismissToast = toast(env.layer, t('emoji.removed', { what }), () => {
          if (!live) return;
          removal.dismiss();
          if (env.engine.me() === as) void editEmoji(env, change, true);
        });
        expires = setTimeout(removal.dismiss, UNDO_MS);
        if (sharedUndos.size > 3) sharedUndos.values().next().value?.dismiss();
      });
    },
    dispose(): void {
      disposed = true;
      offAccount();
      clear();
    },
  };
}
