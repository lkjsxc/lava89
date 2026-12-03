import type { WalletCommand, WalletError, WalletState } from '../engine/wallet-types.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { errorWords, mintName } from './wallet-parts.ts';

type Row = { url: string; phase: 'checking' | 'ready' | 'problem'; error?: WalletError };
type Preview = NonNullable<WalletState['operations'][number]['setupPreview']>;
type Send = (command: WalletCommand) => string | undefined;

export function createWalletSetup(send: Send, draw: () => void) {
  let opened = false;
  let rows: Row[] = [];
  let text = '';
  let request: string | undefined;
  let trusted = false;
  let saving = false;
  let preview: Preview | undefined;
  let error: WalletError | undefined;
  let progress: { saved: number; total: number } | undefined;
  let relays: readonly string[] = [];

  function reset(): void {
    opened = trusted = saving = false;
    rows = [];
    text = '';
    request = preview = error = progress = undefined;
    relays = [];
  }
  function check(): void {
    preview = undefined;
    trusted = false;
    error = undefined;
    if (rows.length) {
      rows = rows.map((r) => ({ url: r.url, phase: 'checking' }));
      request = send({ type: 'setup', mints: rows.map((r) => r.url), relays });
    }
    draw();
  }
  function sync(s: WalletState): void {
    if (s.setupRelays) relays = s.setupRelays;
    if (!opened) return;
    if (s.phase === 'failed') {
      reset();
      return;
    }
    if (!request) {
      if (preview && !s.operations.some((o) => o.setupPreview?.approval === preview?.approval)) {
        preview = undefined;
        trusted = false;
      }
      return;
    }
    const op = s.operations.find((o) => o.id === request && o.type === 'setup');
    if (!op) return;
    if (op.setupMints && !saving) rows = rows.map((r, i) => ({ ...r, ...op.setupMints?.[i] }));
    if (op.setupProgress) progress = op.setupProgress;
    if (op.phase === 'awaiting-trust') {
      preview = op.setupPreview;
      request = undefined;
    } else if (op.phase === 'failed' || op.phase === 'interrupted') {
      error = op.error ?? 'internal';
      request = undefined;
      preview = undefined;
      trusted = false;
      if (!saving)
        rows = rows.map((r) => (r.phase === 'checking' ? { ...r, phase: 'problem', error } : r));
    } else if (op.phase === 'complete') reset();
  }
  function add(): void {
    if (request || saving || rows.length >= 4 || !text.trim()) return;
    const url = text.trim();
    if (url.length > 2048 || rows.some((r) => r.url === url)) return;
    // Do not send a URL containing credentials to the engine.
    try {
      const address = new URL(url);
      if (address.username || address.password || address.search || address.hash) return;
    } catch {
      // The engine reports malformed addresses as problems.
    }
    rows.push({ url, phase: 'checking' });
    text = '';
    check();
  }
  function create(): void {
    if (!trusted || request || saving || !preview) return;
    if (preview.expiresAt <= Date.now()) return check();
    const mints = preview.mints.map((m) => m.url);
    if (!mints.length) return;
    const id = send({ type: 'setup', mints, relays: preview.relays, confirm: preview.approval });
    if (!id) return;
    saving = true;
    progress = { saved: 0, total: preview.relays.length };
    request = id;
    preview = undefined;
    draw();
  }
  function render(s: WalletState): HTMLElement {
    const busy = !!request;
    const editable =
      !busy &&
      !saving &&
      s.setup === 'missing' &&
      !s.operations.some((o) =>
        ['checking', 'publishing', 'signing', 'discovering'].includes(o.phase),
      );
    const field = h('input', {
      type: 'text',
      class: 'input',
      placeholder: t('wtab.setup.address'),
      'aria-label': t('wtab.setup.address'),
      'data-f': 'wallet-mint-address',
      value: text,
      maxlength: 2048,
      disabled: !editable || rows.length >= 4,
      oninput: (e) => {
        text = (e.target as HTMLInputElement).value;
      },
    });
    const submit = h(
      'button',
      {
        class: 'btn',
        type: 'submit',
        disabled: !editable || rows.length >= 4,
        'data-f': 'wallet-mint-add',
      },
      t('wtab.setup.add'),
    );
    const trust = h('input', {
      type: 'checkbox',
      checked: trusted,
      disabled: !editable || !preview,
      'data-f': 'wallet-trust',
      onchange: (e) => {
        trusted = (e.target as HTMLInputElement).checked;
        draw();
      },
    });
    return h(
      'section',
      { class: 'wsec wsetup' },
      h('h3', { class: 'wsec-h' }, t('wtab.mints')),
      h(
        'form',
        {
          class: 'wform',
          onsubmit: (e) => {
            e.preventDefault();
            add();
          },
        },
        field,
        submit,
      ),
      h('p', { class: 'wline muted' }, t('wtab.trust.hint')),
      h(
        'ul',
        { class: 'wmints' },
        ...rows.map((r, i) =>
          h(
            'li',
            { class: 'wsetup-row', 'data-mint-phase': r.phase },
            mintName(r.url),
            h(
              'span',
              { class: 'wbadge', role: 'status' },
              r.phase === 'problem'
                ? t('wtab.setup.problem', { why: errorWords(r.error) })
                : t(r.phase === 'ready' ? 'wtab.ready' : 'wtab.mint.checking'),
            ),
            h(
              'button',
              {
                class: 'btn',
                type: 'button',
                disabled: !editable,
                'aria-label': t('wtab.setup.remove', { mint: r.url }),
                'data-f': 'wallet-mint-remove-' + i,
                onclick: () => {
                  rows.splice(i, 1);
                  check();
                },
              },
              '×',
            ),
          ),
        ),
      ),
      h('h3', { class: 'wsec-h' }, t('wtab.setup.relays')),
      ...relays.map((r) => h('div', { class: 'wline wbreak' }, r)),
      h('label', { class: 'wtrust' }, trust, t('wtab.trust.accept')),
      h(
        'div',
        { class: 'wactions' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-f': 'wallet-create',
            disabled: !editable || !preview || !trusted,
            onclick: create,
          },
          t('wtab.setup.create'),
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-f': 'wallet-cancel',
            disabled: busy && saving,
            onclick: () => {
              reset();
              draw();
            },
          },
          t('wtab.cancel'),
        ),
      ),
      saving && busy && progress
        ? h(
            'p',
            { class: 'wline muted', role: 'status' },
            t('wtab.setup.saving', { n: progress.saved, m: progress.total }),
          )
        : null,
      error
        ? h(
            'p',
            { class: 'wline wpartial', role: 'status' },
            saving && progress && progress.saved > 0 && progress.saved < progress.total
              ? t('wtab.setup.partial')
              : saving && error === 'interrupted'
                ? t('wtab.setup.uncertain')
                : error === 'conflict'
                  ? t('wtab.setup.conflict')
                  : t('wtab.setup.failed', { why: errorWords(error) }),
          )
        : null,
    );
  }
  return {
    reset,
    sync,
    render,
    get opened() {
      return opened;
    },
    get busy() {
      return !!request;
    },
    open(s: WalletState) {
      if (
        s.setup !== 'missing' ||
        !s.setupRelays ||
        s.setupRelays.length < 2 ||
        s.setupRelays.length > 3 ||
        s.operations.some((o) =>
          ['checking', 'publishing', 'signing', 'discovering'].includes(o.phase),
        )
      )
        return;
      relays = s.setupRelays;
      opened = true;
      draw();
    },
  };
}
