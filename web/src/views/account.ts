// The Accounts tab: the accounts on this device, the one in use, and what each can do. Signing in is the Login tab's
// (login.ts). One account box per tab. Closing or leaving it releases all password and backup fields.
import type { Account, Action } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { accountHead } from './account-head.ts';
import { canKey, forget, isPending, keyBox, onPending } from './account-key.ts';
import { passwordForm } from './account-password.ts';
import { protectBox } from './account-protect.ts';
import { createLocalRemoval } from './account-remove.ts';
import { type AccountRow, accountRow } from './account-row.ts';
import { type AccountBox, canVault, lockedAccount, vaultFailure } from './account-vault.ts';
import { type Keyed, reconcile } from './lists.ts';
import { saidName, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

type Kind = 'backup' | 'unlock' | 'protect';

export function mountAccount(el: HTMLElement, env: ViewEnv): () => void {
  const list = h('div', { class: 'alist' });
  const cache: Keyed = new Map(); // bound: 32 device accounts
  const failures = new Map<string, Key>();
  const locking = new Set<string>(); // bound: one in-flight lock per device account
  let opened: { pubkey: string; kind: Kind; handle: AccountBox; locked: boolean } | undefined;
  let removal:
    | { pubkey: string; token?: string; handle: ReturnType<typeof createLocalRemoval> }
    | undefined;
  const replacement = env.engine.signerAuth?.replacement;
  let seenToken: string | undefined;
  let askingRemote = '';
  let active = env.engine.accounts.get().active;
  let disposed = false;
  const head = accountHead(env);
  const state = loadViewState<{ unlock?: string }>(env.instance);
  let requested = state.unlock;
  if (state.unlock) {
    delete state.unlock;
    saveViewState(env.instance, state);
  }

  const dropBox = (): void => {
    opened?.handle.dispose();
    opened?.handle.el.remove();
    opened = undefined;
  };
  const dropRemoval = (cancel = true): void => {
    const old = removal;
    removal = undefined;
    if (!old) return;
    old.handle.dispose();
    if (opened?.pubkey === old.pubkey) dropBox();
    if (cancel && old.token)
      void env.engine.act({ a: 'account.replace', token: old.token, accept: false });
  };
  const pageVisibility = (): void => {
    if (!document.hidden) return offerReplacement();
    if (!removal) return;
    dropRemoval();
    draw();
  };
  const focusRow = (pubkey: string): void =>
    cache
      .get(pubkey)
      ?.node.querySelector<HTMLElement>('[data-f="use"]')
      ?.focus({ preventScroll: true });
  const closeBox = (): void => {
    const pubkey = opened?.pubkey;
    dropBox();
    draw();
    if (pubkey && env.visible.get()) focusRow(pubkey);
  };
  const openBox = (pubkey: string, kind: Kind): void => {
    if (removal?.pubkey !== pubkey || kind === 'protect') dropRemoval();
    dropBox();
    const account = env.engine.accounts.get().accounts.find((a) => a.author.pubkey === pubkey);
    if (account?.signer !== 'local' || (kind !== 'backup' && !canVault(env.engine))) return;
    const handle =
      kind === 'backup'
        ? keyBox(env, pubkey, closeBox, () => openBox(pubkey, 'unlock'))
        : kind === 'protect'
          ? protectBox(env, pubkey, closeBox, () => openBox(pubkey, 'backup'), draw)
          : passwordForm({
              kind: 'unlock',
              submit: 'account.unlock',
              busy: 'account.busy.unlock',
              cancel: closeBox,
              send: (password) => env.engine.act({ a: 'account.unlock', pubkey, password }),
              success: closeBox,
            });
    if (kind === 'unlock') handle.el.classList.add('kbox');
    opened = { pubkey, kind, handle, locked: lockedAccount(env.engine, account) };
    draw();
    queueMicrotask(() => {
      if (opened?.handle === handle && env.visible.get()) handle.focus?.();
    });
  };
  const act = async (action: Action): Promise<boolean> => {
    const r = await env.engine.act(action);
    if (!r.ok && r.error?.code !== 'account-replacement' && !disposed)
      toast(env.layer, t(`error.${r.error?.code ?? 'internal'}` as Key));
    return r.ok;
  };
  const remove = async (account: Account): Promise<void> => {
    const { signer, author } = account;
    const pubkey = author.pubkey;
    dropRemoval();
    askingRemote = '';
    if (opened?.pubkey === pubkey) dropBox();
    if (!(await act({ a: 'account.remove', pubkey }))) {
      if (signer === 'local') draw();
      return;
    }
    forget(pubkey);
    if (disposed) return;
    const again =
      signer === 'none'
        ? () => void act({ a: 'account.add', how: 'key', key: author.npub })
        : signer === 'extension'
          ? () => void act({ a: 'account.add', how: 'extension' })
          : undefined;
    toast(env.layer, t('account.removed', { name: saidName(author) }), again);
  };
  const startRemoval = (account: Account, token?: string): void => {
    const pubkey = account.author.pubkey;
    dropRemoval();
    askingRemote = account.signer === 'remote' ? pubkey : '';
    if (askingRemote) return draw();
    dropBox();
    const handle = createLocalRemoval(
      account,
      token !== undefined,
      () => env.engine.accounts.get().accounts.map((a) => a.author),
      {
        backup: canKey(env) ? () => openBox(pubkey, 'backup') : undefined,
        cancel: () => {
          dropRemoval();
          draw();
          focusRow(pubkey);
        },
        confirm: () => {
          if (!token) return void remove(account);
          dropRemoval(false);
          draw();
          void act({ a: 'account.replace', token, accept: true });
        },
      },
    );
    removal = { pubkey, token, handle };
    draw();
    handle.focus();
  };
  function offerReplacement(): void {
    const offer = replacement?.get();
    if (!offer && removal?.token) {
      dropRemoval(false);
      draw();
    }
    if (!offer || offer.token === seenToken || !env.visible.get() || document.hidden) return;
    const account = env.engine.accounts
      .get()
      .accounts.find((a) => a.author.pubkey === offer.pubkey);
    if (account?.signer !== 'local') return;
    seenToken = offer.token;
    startRemoval(account, offer.token);
  }
  const lock = async (pubkey: string): Promise<void> => {
    if (locking.has(pubkey)) return;
    locking.add(pubkey);
    if (opened?.pubkey === pubkey) dropBox();
    failures.delete(pubkey);
    draw();
    const r = await env.engine.act({ a: 'account.lock', pubkey });
    locking.delete(pubkey);
    if (disposed) return;
    if (!r.ok) failures.set(pubkey, vaultFailure(r.error?.code, 'unlock'));
    draw();
  };

  function draw(): void {
    if (disposed) return;
    const all = env.engine.accounts.get();
    const target = all.accounts.find((account) => account.author.pubkey === removal?.pubkey);
    if (active !== all.active || target?.signer !== 'local' || !env.visible.get()) dropRemoval();
    active = all.active;
    if (
      askingRemote &&
      !all.accounts.some((a) => a.author.pubkey === askingRemote && a.signer === 'remote')
    )
      askingRemote = '';
    const able = canKey(env);
    const vault = canVault(env.engine);
    if (opened) {
      const account = all.accounts.find((a) => a.author.pubkey === opened?.pubkey);
      const locked = lockedAccount(env.engine, account);
      if (
        account?.signer !== 'local' ||
        (opened.kind !== 'backup' && !vault) ||
        (opened.kind === 'protect' && locked)
      )
        dropBox();
      else if (opened.kind === 'unlock' && !locked) {
        const pubkey = opened.pubkey;
        dropBox();
        queueMicrotask(() => focusRow(pubkey));
      } else if (opened.kind === 'backup' && locked !== opened.locked) {
        const pubkey = opened.pubkey;
        openBox(pubkey, 'backup');
        return;
      }
    }
    for (const pubkey of failures.keys())
      if (!all.accounts.some((a) => a.author.pubkey === pubkey)) failures.delete(pubkey);
    reconcile(
      list,
      cache,
      all.accounts.map(
        (account): AccountRow => ({
          key: account.author.pubkey,
          account,
          active: account.author.pubkey === all.active,
          asking: (removal?.pubkey ?? askingRemote) === account.author.pubkey,
          box: opened?.pubkey === account.author.pubkey ? opened.kind : '',
          canKey: able,
          vault,
          locking: locking.has(account.author.pubkey),
          failure: failures.get(account.author.pubkey),
        }),
      ),
      (a) =>
        accountRow(a, env, {
          use: (pubkey) => void act({ a: 'account.use', pubkey }),
          ask: (pubkey) => {
            if (pubkey) return startRemoval(a.account);
            askingRemote = '';
            draw();
          },
          remove: (row) => void remove(row.account),
          box: openBox,
          lock: (pubkey) => void lock(pubkey),
        }),
    );
    if (opened) {
      const slot = cache.get(opened.pubkey)?.node.querySelector('.account-box-slot');
      if (slot && opened.handle.el.parentElement !== slot) slot.append(opened.handle.el);
    }
    if (removal && target) {
      removal.handle.sync(target);
      const slot = cache.get(removal.pubkey)?.node.querySelector('.account-box-slot');
      if (slot && removal.handle.el.parentElement !== slot) slot.prepend(removal.handle.el);
    }
    list.hidden = !all.accounts.length;
    head.sync(all.accounts.length);
    if (!env.visible.get()) return;
    if (requested && vault && all.accounts.some((a) => a.author.pubkey === requested)) {
      const pubkey = requested;
      requested = undefined;
      if (
        lockedAccount(
          env.engine,
          all.accounts.find((a) => a.author.pubkey === pubkey),
        )
      )
        openBox(pubkey, 'unlock');
    } else if (!opened && !removal && able) {
      const fresh = all.accounts.find((a) => isPending(a.author.pubkey));
      if (fresh) openBox(fresh.author.pubkey, 'backup');
    }
  }

  el.classList.add('pad', 'acctv');
  el.tabIndex = -1;
  el.replaceChildren(head.head, list, head.empty);
  draw();
  document.addEventListener('visibilitychange', pageVisibility);
  const offs = [
    env.engine.accounts.subscribe(draw),
    env.engine.info.subscribe(draw),
    onPending(draw),
    replacement?.subscribe(offerReplacement),
    env.visible.subscribe((on) => {
      if (!on) dropBox();
      draw();
      if (on) offerReplacement();
    }),
  ];
  offerReplacement();
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', pageVisibility);
    dropRemoval();
    dropBox();
    offs.forEach((off) => off?.());
    failures.clear();
    locking.clear();
  };
}
