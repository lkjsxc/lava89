import type { WalletCommand, WalletIncoming, WalletState } from '../engine/wallet-types.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { avatar, displayName } from './parts.ts';
import { amount, errorWords, mintName } from './wallet-parts.ts';

type Send = (command: WalletCommand) => string | undefined;
const trusted = (s: WalletState, row: WalletIncoming): boolean =>
  s.nutzapInfo.phase === 'ready' &&
  s.nutzapInfo.mints.some((m) => m.url === row.mint && m.units.includes('sat'));
const settled = new Set(['complete', 'failed', 'interrupted', 'unsupported']);

export function createWalletReceive(send: Send, draw: () => void) {
  let opened = false;
  let request: string | undefined;
  let queue: string[] = [];
  let active: string | undefined;
  const errors = new Map<string, NonNullable<WalletState['operations'][number]['error']>>();
  function reset(): void {
    opened = false;
    request = active = undefined;
    queue = [];
    errors.clear();
  }
  function can(s: WalletState): boolean {
    return (
      s.phase === 'ready' &&
      s.discovery === 'complete' &&
      !request &&
      !s.operations.some((o) => !settled.has(o.phase) || !!o.journal)
    );
  }
  function next(s: WalletState): void {
    if (!can(s)) {
      queue = [];
      return;
    }
    const id = queue.shift();
    const row = s.incoming?.find((r) => r.event === id && r.phase === 'unverified');
    if (!row || !trusted(s, row)) {
      queue = [];
      return;
    }
    active = row.event;
    errors.delete(active);
    request = send({ type: 'redeem', event: active });
    if (!request) {
      active = undefined;
      queue = [];
    }
  }
  function begin(s: WalletState, rows: readonly WalletIncoming[]): void {
    if (!can(s)) return;
    queue = rows.filter((r) => r.phase === 'unverified' && trusted(s, r)).map((r) => r.event);
    next(s);
    draw();
  }
  function sync(s: WalletState): void {
    const op = s.operations.findLast((o) => o.type === 'redeem' || o.type === 'retry');
    for (const o of s.operations)
      if (o.phase === 'failed' && o.event) errors.set(o.event, o.error ?? 'internal');
    // At most the incoming window's rows are retained, never a growing history.
    if (s.incoming)
      for (const id of errors.keys())
        if (!s.incoming.some((r) => r.event === id)) errors.delete(id);
    if (request && (s.phase === 'failed' || s.setup !== 'configured')) {
      request = active = undefined;
      queue = [];
    }
    if (request && op?.id === request && settled.has(op.phase)) {
      request = active = undefined;
      if (op.phase !== 'complete') queue = [];
      // Dispatch only after the final state; the Worker serializes claims.
      if (queue.length)
        queueMicrotask(() => {
          if (opened && !request) {
            next(s);
            draw();
          }
        });
    }
  }
  function row(s: WalletState, r: WalletIncoming, now: number): HTMLElement {
    const ok = trusted(s, r);
    const op = s.operations.findLast((o) => o.event === r.event || o.journal?.event === r.event);
    const working = r.event === active || !!(op && !settled.has(op.phase));
    const error = errors.get(r.event);
    const author = knownPerson(r.sender) ?? r.author ?? { pubkey: r.sender, npub: '', name: '' };
    const phase =
      r.phase === 'redeemed'
        ? 'redeemed'
        : working
          ? 'redeeming'
          : error
            ? 'refused'
            : !ok
              ? 'untrusted'
              : r.phase === 'pending'
                ? 'pending'
                : 'ready';
    return h(
      'li',
      { class: 'wincoming-row', 'data-redeem-phase': phase, 'data-nutzap': r.event },
      h(
        'div',
        { class: 'wincoming-person' },
        avatar(author, 'av sm'),
        h('span', { class: 'clip' }, ...displayName(author)),
      ),
      h('b', { class: 'wact-amount' }, '+' + amount(r.amount) + ' sat'),
      h(
        'div',
        { class: 'wincoming-details' },
        mintName(r.mint),
        h(
          'time',
          { class: 'muted', datetime: new Date(r.at).toISOString(), title: fullTime(r.at) },
          dayOf(r.at) === dayOf(now) ? clockOf(r.at) : dayOf(r.at) + ' ' + clockOf(r.at),
        ),
      ),
      h(
        'span',
        { class: 'wbadge', role: 'status' },
        phase === 'refused'
          ? t('wtab.receive.refused', { why: errorWords(error) })
          : t(`wtab.receive.${phase}`),
      ),
      r.phase === 'unverified' && ok && !working
        ? h(
            'button',
            {
              class: 'btn',
              type: 'button',
              'data-f': 'wallet-redeem',
              disabled: !can(s),
              onclick: () => begin(s, [r]),
            },
            t('wtab.receive.redeem'),
          )
        : null,
    );
  }
  function render(s: WalletState, now: number): HTMLElement {
    const rows = s.incoming ?? [];
    const journal = s.operations.findLast((o) => o.journal);
    return h(
      'section',
      { class: 'wsec wreceive' },
      h('h3', { class: 'wsec-h' }, t('wtab.receive.title')),
      h('p', { class: 'wline muted' }, t('wtab.receive.mints')),
      h('div', { class: 'wmint-hosts' }, ...s.nutzapInfo.mints.map((m) => mintName(m.url))),
      journal
        ? h(
            'p',
            { class: 'wline', role: 'status' },
            t(
              journal.phase === 'interrupted'
                ? 'wtab.receive.interrupted'
                : 'wtab.receive.recovery',
            ),
          )
        : null,
      journal?.phase === 'interrupted' && journal.retryable && journal.journal
        ? h(
            'button',
            {
              class: 'btn',
              type: 'button',
              'data-f': 'wallet-retry',
              disabled: !!request,
              onclick: () => {
                request = send({ type: 'retry', operation: journal.journal!.operation });
                active = journal.journal!.event;
                draw();
              },
            },
            t('wtab.receive.retry'),
          )
        : null,
      h(
        'div',
        { class: 'wreceive-head' },
        h('h3', { class: 'wsec-h' }, t('wtab.receive.incoming')),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-f': 'wallet-redeem-all',
            disabled: !can(s) || !rows.some((r) => trusted(s, r) && r.phase === 'unverified'),
            onclick: () => begin(s, rows),
          },
          t('wtab.receive.all'),
        ),
      ),
      rows.length
        ? h('ul', { class: 'wmints' }, ...rows.map((r) => row(s, r, now)))
        : h('p', { class: 'wline muted' }, t('wtab.receive.empty')),
      rows.some((r) => !trusted(s, r))
        ? h('p', { class: 'wline muted' }, t('wtab.receive.trustHint'))
        : null,
    );
  }
  return {
    close() {
      opened = false;
      queue = [];
    },
    reset,
    sync,
    render,
    get opened() {
      return opened;
    },
    get busy() {
      return !!request || queue.length > 0;
    },
    toggle() {
      if (!request) {
        opened = !opened;
        queue = [];
        draw();
      }
    },
  };
}
