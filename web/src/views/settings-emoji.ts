// The selected account's public emoji list, in its own order. Settings owns editing; the picker only chooses.
import type { EmojiChange, EmojiRow, EmojiSetRow, Row } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import { UNDO_MS } from '../shared/undo.ts';
import { ability, able, drawOff, readOnlyLine } from './can.ts';
import { editEmoji, emojiEditState, emojiStatus } from './emoji-edit.ts';
import { emojiPicture } from './emoji-preview.ts';
import { type Keyed, reconcile, watchList } from './lists.ts';
import { faceButton, nameButton, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { createEmojiForm } from './settings-emoji-form.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';
import { removeButton } from './settings-lists.ts';

type Managed = EmojiRow | EmojiSetRow;
type Removal = { change: EmojiChange; account: string; absent: boolean; dismiss(): void };
export function emojiEntry(env: ViewEnv): { entry: Entry; dispose(): void } {
  const direct = h('div', { class: 'semoji-grid' });
  const sets = h('div', { class: 'slist semoji-sets' });
  const none = h('div', { class: 'muted snone', role: 'status' });
  const why = h('div');
  const ownTitle = h('div', { class: 'muted semoji-heading' }, t('emoji.mine'));
  const directNodes: Keyed = new Map();
  const setNodes: Keyed = new Map(); // Together bounded by the engine's 400 rows and 32 references.
  const publication = emojiStatus(env);
  let current: readonly Managed[] = [];
  let disposed = false;
  let pending: Removal | undefined; // One in-flight removal can later succeed through Retry.
  const undos = new Set<Removal>(); // At most three, each retired with its toast.
  const has = (change: EmojiChange): boolean =>
    current.some((row) =>
      change.type === 'set'
        ? row.kind === 'emojiSet' && row.address === change.reference
        : row.kind === 'emoji' && row.code === change.code && row.url === change.url,
    );
  const clearUndos = (): void => {
    pending?.dismiss();
    for (const undo of undos) undo.dismiss();
  };
  const remove = (change: EmojiChange, what: string): void => {
    const as = env.engine.me();
    const status = emojiEditState(env.engine).status.get();
    if (status.account === as && ['signing', 'sending'].includes(status.phase)) return;
    pending?.dismiss();
    let live = true;
    let dismissToast: (() => void) | undefined;
    let expires: ReturnType<typeof setTimeout> | undefined;
    const removal: Removal = {
      change,
      account: as,
      absent: !has(change),
      dismiss() {
        if (!live) return;
        live = false;
        clearTimeout(expires);
        dismissToast?.();
        undos.delete(removal);
        if (pending === removal) pending = undefined;
      },
    };
    pending = removal;
    void editEmoji(env, change, false, () => {
      if (!live || disposed || env.engine.me() !== as) return removal.dismiss();
      if (pending === removal) pending = undefined;
      undos.add(removal);
      dismissToast = toast(env.layer, t('emoji.removed', { what }), () => {
        if (!live) return;
        removal.dismiss();
        if (!disposed && env.engine.me() === as) void editEmoji(env, change, true);
      });
      expires = setTimeout(removal.dismiss, UNDO_MS);
      if (undos.size > 3) undos.values().next().value?.dismiss();
    });
  };
  const drop = (change: EmojiChange, what: string): HTMLElement => {
    const button = removeButton(what, () => void remove(change, what));
    drawOff(button, ability(env.engine));
    return button;
  };
  const renderEmoji = (row: EmojiRow): HTMLElement =>
    h(
      'div',
      { class: 'semoji-item' },
      emojiPicture(`:${row.code}:`, row.url, 'semoji-picture'),
      h('span', { class: 'clip semoji-code', title: `:${row.code}:` }, `:${row.code}:`),
      drop({ type: 'emoji', code: row.code, url: row.url, address: row.address }, `:${row.code}:`),
    );
  const renderSet = (row: EmojiSetRow): HTMLElement =>
    h(
      'div',
      { class: 'srow semoji-set' },
      faceButton(row.author, env, 'av sm'),
      h(
        'div',
        { class: 'semoji-set-body' },
        h('b', { class: 'clip', title: row.title }, row.title),
        h(
          'div',
          { class: 'semoji-set-by' },
          nameButton(row.author, env),
          h(
            'span',
            { class: 'muted' },
            row.available ? t('emoji.count', { n: row.count }) : t('emoji.unavailable'),
          ),
        ),
        h(
          'div',
          { class: 'semoji-previews' },
          row.preview
            .slice(0, 6)
            .map((emoji) => emojiPicture(`:${emoji.code}:`, emoji.url, 'semoji-picture')),
        ),
      ),
      drop({ type: 'set', reference: row.address }, row.title),
    );
  const add = (change: EmojiChange): Promise<boolean> => editEmoji(env, change, true);
  const form = createEmojiForm(env, add);
  const reference = h('input', {
    type: 'text',
    placeholder: t('emoji.setHint'),
    'aria-label': t('emoji.setAddress'),
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    maxlength: 4096,
    required: true,
  });
  const setButton = h('button', { class: 'btn', type: 'submit' }, t('emoji.addSet'));
  setButton.addEventListener('click', (event) => {
    if (ability(env.engine) !== 'ok') {
      event.preventDefault();
      able(env);
    }
  });
  const setForm = h(
    'form',
    {
      class: 'semoji-form',
      onsubmit: async (event) => {
        event.preventDefault();
        if (!able(env)) return;
        const as = env.engine.me();
        const before = reference.value;
        if (await add({ type: 'set', reference: before.trim() })) {
          if (env.engine.me() === as && reference.value === before) reference.value = '';
        }
      },
    },
    h('label', null, h('span', { class: 'muted' }, t('emoji.setAddress')), reference),
    h('div', { class: 'actions' }, setButton),
  );
  const [group = '', title = ''] = t('set.emoji').split(': ');
  const node = frame(
    group,
    title,
    null,
    h('div', { class: 'muted' }, t('set.emoji.d')),
    why,
    h('div', { class: 'sbox semoji-box', tabindex: -1 }, ownTitle, direct, sets, none),
    form.el,
    setForm,
    publication.el,
  );
  node.dataset.entry = 'emoji';
  let as = env.engine.me();
  const syncAuthority = (): void => {
    if (as !== env.engine.me()) {
      clearUndos();
      as = env.engine.me();
      reference.value = '';
    }
    const can = ability(env.engine);
    reference.readOnly = can !== 'ok';
    drawOff(setButton, can);
    for (const button of node.querySelectorAll<HTMLElement>('[data-f="remove"]'))
      drawOff(button, can);
    replaceChildren(
      why,
      can === 'ok'
        ? null
        : can === 'signed-out'
          ? h(
              'div',
              { class: 'rowhy' },
              h('span', null, t('emoji.signin')),
              h('button', { class: 'lnk', onclick: () => env.open('account') }, t('bar.signedOut')),
            )
          : readOnlyLine(env, 'readonly.settings'),
    );
  };
  const draw = (rows: readonly Row[], loaded: boolean, failed: boolean): void => {
    const managed = rows.filter(
      (row): row is Managed => row.kind === 'emoji' || row.kind === 'emojiSet',
    );
    current = managed;
    for (const removal of pending ? [...undos, pending] : undos) {
      if (removal.account !== env.engine.me()) removal.dismiss();
      else if (!has(removal.change)) removal.absent = true;
      // A pre-removal snapshot may race Saved; only an observed return invalidates Undo.
      else if (removal.absent) removal.dismiss();
    }
    const own = managed.filter((row): row is EmojiRow => row.kind === 'emoji');
    const saved = managed.filter((row): row is EmojiSetRow => row.kind === 'emojiSet');
    reconcile(direct, directNodes, own, renderEmoji);
    reconcile(sets, setNodes, saved, renderSet);
    ownTitle.hidden = !own.length;
    none.hidden = !!managed.length;
    none.textContent = failed ? t('feed.failed') : !loaded ? t('feed.loading') : t('emoji.empty');
  };
  const off = watchList(env, 'emoji-list', (rows, loaded, state) =>
    draw(rows, loaded, state?.phase === 'failed'),
  );
  const accountOff = env.engine.accounts.subscribe(syncAuthority);
  syncAuthority();
  return {
    entry: {
      group,
      text: searchText(
        both('set.emoji'),
        both('set.emoji.d'),
        'emoji custom emoji 絵文字 カスタム絵文字',
      ),
      node,
      sync: () => false,
    },
    dispose() {
      disposed = true;
      clearUndos();
      off();
      accountOff();
      form.dispose();
      publication.dispose();
    },
  };
}
