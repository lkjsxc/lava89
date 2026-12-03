// The editor belongs to the mounted profile, not to a transient header redraw.
import type { Author, ProfileRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { MenuItem } from '../wm/menus.ts';
import { able, failureText } from './can.ts';
import { nameText } from './parts.ts';
import type { ViewEnv } from './registry.ts';

type Edit = {
  account: string;
  pubkey: string;
  value: string;
  open: boolean;
  busy: boolean;
  error?: string;
  draw?: (focus?: boolean) => void;
  initial: string;
};
const states = new WeakMap<ViewEnv, Edit>();

export const petnameProfileName = (a: Author): string =>
  a.profileName !== undefined &&
  a.profileName !== a.name &&
  a.profileName !== a.pubkey &&
  a.profileName !== a.npub
    ? nameText(a.profileName)
    : '';

export function petnameEditor(
  row: ProfileRow,
  env: ViewEnv,
): { host: HTMLElement; item?: MenuItem } {
  const a = row.author;
  const host = h('div', { class: 'petname-host' });
  if (!row.followed || row.self || !row.petnamePeers) {
    states.delete(env);
    return { host };
  }
  const account = env.engine.me();
  if (!account) {
    states.delete(env);
    return { host };
  }
  let state = states.get(env);
  if (!state || state.account !== account || state.pubkey !== a.pubkey) {
    state = { account, pubkey: a.pubkey, value: '', initial: '', open: false, busy: false };
    states.set(env, state);
  }
  const edit = state;
  edit.initial = a.profileName !== undefined ? a.name : '';
  const draw = (focus = false): void => {
    host.replaceChildren();
    if (!edit.open) return;
    const input = h('input', {
      type: 'text',
      value: edit.value,
      'aria-label': t('petname.name'),
      disabled: edit.busy,
      oninput: () => {
        edit.value = Array.from(input.value).slice(0, 64).join('');
        input.value = edit.value;
        warning();
      },
    });
    const duplicate = h('div', { class: 'muted' });
    const warning = (): void => {
      const other = row.petnamePeers?.find(([name]) => name === edit.value.trim())?.[1];
      duplicate.textContent = other ? t('petname.duplicate', { other }) : '';
    };
    const save = async (value: string): Promise<void> => {
      if (edit.busy || env.engine.me() !== account || !able(env)) return;
      edit.busy = true;
      edit.error = undefined;
      edit.draw?.();
      const result = await env.engine.act({
        a: 'petname.set',
        as: account,
        pubkey: a.pubkey,
        name: value,
      });
      edit.busy = false;
      if (result.ok) edit.open = false;
      else
        edit.error = t('write.failed', {
          reason: failureText(
            result.error?.code === 'stale-list' ? { code: 'rejected' } : result.error,
          ),
        });
      edit.draw?.();
    };
    const button = (key: Key, run: () => void, primary = false): HTMLElement =>
      h(
        'button',
        {
          type: 'button',
          class: primary ? 'btn primary' : 'btn',
          disabled: edit.busy,
          onclick: run,
        },
        t(key),
      );
    host.append(
      h(
        'form',
        {
          class: 'petname-editor',
          onsubmit: (e) => {
            e.preventDefault();
            void save(edit.value);
          },
        },
        input,
        h('div', { class: 'muted' }, t('petname.public')),
        duplicate,
        edit.error ? h('div', { role: 'alert' }, edit.error) : null,
        h(
          'div',
          { class: 'petname-actions' },
          h(
            'button',
            { class: 'btn primary', type: 'submit', disabled: edit.busy, 'aria-busy': edit.busy },
            t(edit.busy ? 'write.sending' : 'pedit.save'),
          ),
          button('sheet.cancel', () => {
            edit.open = false;
            draw();
          }),
          a.profileName !== undefined
            ? button('petname.clear', () => {
                edit.value = '';
                void save('');
              })
            : null,
        ),
      ),
    );
    warning();
    if (focus) input.focus();
  };
  edit.draw = draw;
  draw();
  return {
    host,
    item: {
      label: t(a.profileName !== undefined ? 'petname.edit' : 'petname.set'),
      run: () => {
        if (states.get(env) !== edit || env.engine.me() !== account || !able(env)) return;
        edit.open = true;
        edit.value = edit.initial;
        edit.error = undefined;
        edit.draw?.(true);
      },
    },
  };
}
