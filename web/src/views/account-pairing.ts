// Client-initiated NIP-46 pairing. Only the Worker can grant a remote account.
import QRCode from 'qrcode';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import type { ViewEnv } from './registry.ts';

function qr(uri: string): HTMLCanvasElement {
  const modules = QRCode.create(uri, { errorCorrectionLevel: 'M' }).modules;
  const scale = Math.max(1, Math.floor(260 / (modules.size + 8)));
  const size = (modules.size + 8) * scale;
  const canvas = h('canvas', {
    class: 'pair-qr',
    width: size,
    height: size,
    role: 'img',
    'aria-label': t('account.pair.qr'),
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  // The code itself has fixed black/white contrast and a four-module quiet zone.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let row = 0; row < modules.size; row++)
    for (let col = 0; col < modules.size; col++)
      if (modules.get(row, col)) ctx.fillRect((col + 4) * scale, (row + 4) * scale, scale, scale);
  return canvas;
}

export function mountSignerPairing(env: ViewEnv, beforeStart: () => void) {
  const client = env.engine.signerAuth?.pairing;
  const el = h('div', { class: 'away signer-pairing', hidden: true });
  const entry = h(
    'button',
    { class: 'btn wide', onclick: () => void start() },
    t('account.pair.entry'),
  );
  const stateLine = h('div', { class: 'asaid muted pair-actions' });
  const actions = h('div', { class: 'pair-actions' });
  const panel = h('div', { class: 'pair-panel' });
  const message = h('span', { 'aria-live': 'polite' });
  const cancelButton = h(
    'button',
    {
      class: 'btn',
      onclick: () => void cancel(),
    },
    t('account.cancel'),
  );
  const retry = h('button', { class: 'btn', onclick: () => void start() }, t('account.pair.retry'));
  stateLine.append(message, cancelButton, retry);
  el.append(entry, panel, stateLine);
  let disposed = false,
    busy = false,
    blocked = false,
    shown = false;
  let failure: Key | undefined;
  let renderedUri: string | undefined;
  let lease: (() => void) | undefined;
  function clear(): void {
    renderedUri = undefined;
    shown = false;
    actions.replaceChildren();
    panel.replaceChildren();
  }
  function reveal(): void {
    if (!disposed && env.visible.get()) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function draw(): void {
    if (disposed) return;
    const state = client?.state.get();
    // A Worker without pairing support never answers the pairing watch.
    el.hidden = !state;
    const waiting = state?.phase === 'waiting';
    entry.hidden = waiting || state?.phase === 'expired';
    entry.disabled = blocked || busy;
    cancelButton.hidden = !waiting;
    retry.hidden = state?.phase !== 'expired';
    cancelButton.disabled = retry.disabled = busy || blocked;
    panel.inert = busy || blocked;
    stateLine.hidden = !waiting && state?.phase !== 'expired' && !busy && !failure;
    message.textContent = t(
      failure ?? (state?.phase === 'expired' ? 'account.pair.timeout' : 'account.pair.waiting'),
    );
    if (!waiting || !state.uri) {
      clear();
      return;
    }
    if (renderedUri === state.uri) return;
    clear();
    const uri = state.uri;
    renderedUri = uri;
    const live = () => {
      const current = client?.state.get();
      return current?.phase === 'waiting' && current.uri === uri && Date.now() < current.expiresAt;
    };
    const open = h(
      'a',
      {
        class: 'btn primary pair-open',
        href: uri,
        onclick: (e) => {
          if (!live()) e.preventDefault();
        },
      },
      t('account.pair.open'),
    );
    const code = qr(uri);
    const show = h(
      'button',
      {
        class: 'btn pair-show-qr',
        'aria-expanded': false,
        onclick: () => {
          shown = !shown;
          code.classList.toggle('revealed', shown);
          show.textContent = t(shown ? 'account.pair.hideQr' : 'account.pair.showQr');
          show.setAttribute('aria-expanded', String(shown));
          if (shown) reveal();
        },
      },
      t('account.pair.showQr'),
    );
    const copy = h(
      'button',
      {
        class: 'btn',
        onclick: async () => {
          if (!live()) return;
          try {
            await navigator.clipboard.writeText(uri);
            if (!disposed && renderedUri === uri) message.textContent = t('account.pair.copied');
          } catch {
            if (!disposed && renderedUri === uri)
              message.textContent = t('account.pair.copyFailed');
          }
        },
      },
      t('account.pair.copy'),
    );
    actions.append(open, show, copy);
    panel.append(actions, code);
  }
  async function start(): Promise<void> {
    if (busy || blocked) return;
    beforeStart();
    busy = true;
    failure = undefined;
    draw();
    const result = await env.engine.act({ a: 'account.add', how: 'pair-start' });
    busy = false;
    if (!result.ok) failure = `error.${result.error?.code ?? 'internal'}` as Key;
    draw();
    if (result.ok) reveal();
  }
  async function cancel(): Promise<void> {
    if (busy || blocked || client?.state.get()?.phase !== 'waiting') return;
    busy = true;
    failure = undefined;
    draw();
    const result = await env.engine.act({ a: 'account.add', how: 'pair-cancel' });
    busy = false;
    if (!result.ok) failure = `error.${result.error?.code ?? 'internal'}` as Key;
    draw();
  }
  const visible = (): void => {
    if (env.visible.get() && client && !lease) lease = client.acquire();
    else if (!env.visible.get() && lease) {
      lease();
      lease = undefined;
    }
  };
  const off = client?.state.subscribe(draw);
  const offVisible = env.visible.subscribe(visible);
  visible();
  draw();
  return {
    el,
    sync(disabled: boolean) {
      blocked = disabled;
      draw();
    },
    dispose() {
      disposed = true;
      clear();
      lease?.();
      off?.();
      offVisible();
    },
  };
}
