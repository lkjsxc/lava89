// What the Wallet tab draws from one `WalletState`: balances per mint and unit, the public Nutzap receiving info,
// history. Pure drawing: it opens nothing, sends nothing, and the state it is given never holds a secret or a proof.
import type { WalletActivity, WalletMint, WalletState } from '../engine/wallet-types.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { plainName } from './parts.ts';

export type WalletSigner = 'local' | 'extension' | 'remote' | 'none';
const DASH = '–';

export const amount = (n: number): string => n.toLocaleString(getLang());
export const errorWords = (error: WalletState['error']): string =>
  t(`wtab.err.${error ?? 'internal'}` as Key);
/** The host of a mint address, whole address in the title; text that is not an address is shown as it is. */
export function mintName(url: string): HTMLElement {
  let host = url;
  try {
    host = new URL(url).host || url;
  } catch {
    // Shown as given.
  }
  return h('bdi', { class: 'wmint-name', title: url }, host);
}
const figure = (label: Key, value: string, kind: string): HTMLElement =>
  h('span', { class: `wf ${kind}` }, h('small', null, t(label)), h('b', null, value));
const line = (key: Key, vars?: Record<string, string | number>, cls = 'muted'): HTMLElement =>
  h('p', { class: `wline ${cls}` }, t(key, vars));
const section = (title: Key, ...body: (Node | null)[]): HTMLElement =>
  h('section', { class: 'wsec' }, h('h3', { class: 'wsec-h' }, t(title)), ...body);

/** Unspent per unit over the mints that answered; the mints left out are counted, never guessed. */
export function totals(mints: readonly WalletMint[]): HTMLElement | null {
  const units = new Map<string, { sum: number; skipped: number }>();
  for (const m of mints) {
    const u = units.get(m.unit) ?? { sum: 0, skipped: 0 };
    if (m.verification === 'verified') u.sum += m.available;
    else u.skipped++;
    units.set(m.unit, u);
  }
  if (!units.size) return null;
  return section(
    'wtab.balance',
    h(
      'div',
      { class: 'wtotals' },
      ...[...units].map(([unit, u]) =>
        h(
          'div',
          { class: 'wtotal', 'data-unit': unit },
          h('b', null, amount(u.sum)),
          h('span', null, unit),
          u.skipped
            ? h('small', { class: 'muted' }, t('wtab.total.skipped', { n: u.skipped }))
            : null,
        ),
      ),
    ),
  );
}
function unitRow(m: WalletMint): HTMLElement {
  const checked = m.verification === 'verified';
  const status =
    m.verification === 'checking'
      ? t('wtab.mint.checking')
      : m.verification === 'failed'
        ? t('wtab.mint.failed', { why: errorWords(m.error) })
        : m.verification === 'not-checked'
          ? t('wtab.mint.notChecked')
          : '';
  return h(
    'div',
    { class: 'wunit', 'data-verification': m.verification },
    h('span', { class: 'wunit-name' }, m.unit),
    figure('wtab.unspent', checked ? amount(m.available) : DASH, 'wf-unspent'),
    figure('wtab.pending', checked ? amount(m.pending) : DASH, 'wf-pending'),
    figure('wtab.unchecked', amount(m.unverified), 'wf-unchecked'),
    status ? h('span', { class: 'wunit-state muted', role: 'status' }, status) : null,
  );
}
export function mints(list: readonly WalletMint[]): HTMLElement | null {
  const byMint = new Map<string, WalletMint[]>();
  for (const m of list) byMint.set(m.url, [...(byMint.get(m.url) ?? []), m]);
  if (!byMint.size) return null;
  return section(
    'wtab.mints',
    h(
      'ul',
      { class: 'wmints' },
      ...[...byMint].map(([url, units]) =>
        h('li', { class: 'wmint' }, mintName(url), ...units.map(unitRow)),
      ),
    ),
  );
}
const shortKey = (hex: string): string =>
  hex.length > 20 ? `${hex.slice(0, 8)}…${hex.slice(-8)}` : hex;
export function nutzap(info: WalletState['nutzapInfo']): HTMLElement {
  if (info.phase !== 'ready')
    return section('wtab.nutzap', line(`wtab.nutzap.${info.phase}` as Key));
  const row = (label: Key, ...value: Node[]): HTMLElement[] => [
    h('dt', null, t(label)),
    h('dd', null, ...value),
  ];
  return section(
    'wtab.nutzap',
    h(
      'dl',
      { class: 'wkv' },
      ...(info.pubkey
        ? row('wtab.nutzap.key', h('code', { title: info.pubkey }, shortKey(info.pubkey)))
        : []),
      ...row('wtab.nutzap.relays', ...info.relays.map((r) => h('div', { class: 'wbreak' }, r))),
      ...row(
        'wtab.nutzap.mints',
        ...info.mints.map((m) =>
          h('div', { class: 'wbreak' }, mintName(m.url), ` (${m.units.join(', ')})`),
        ),
      ),
    ),
  );
}
function activityRow(a: WalletActivity, now: number): HTMLElement {
  const same = dayOf(a.at) === dayOf(now);
  return h(
    'li',
    { class: `wact wact-${a.direction}` },
    h(
      'span',
      { class: 'wact-dir' },
      t(
        a.status === 'expired'
          ? 'wtab.history.expired'
          : a.method === 'lightning' && a.direction === 'in'
            ? 'wtab.history.added'
            : a.method === 'lightning' && a.direction === 'out'
              ? 'wtab.history.withdrawn'
              : a.direction === 'in'
                ? 'wtab.history.in'
                : 'wtab.history.out',
      ),
    ),
    h(
      'b',
      { class: 'wact-amount' },
      a.status === 'expired'
        ? DASH
        : `${a.direction === 'in' ? '+' : '−'}${amount(a.amount)} ${a.unit}`,
    ),
    h(
      'time',
      { class: 'wact-at muted', datetime: new Date(a.at).toISOString(), title: fullTime(a.at) },
      same ? clockOf(a.at) : `${dayOf(a.at)} ${clockOf(a.at)}`,
    ),
    a.method === 'lightning'
      ? h(
          'span',
          { class: 'wact-note muted' },
          a.status === 'pending'
            ? t('wtab.withdraw.historyPending')
            : a.fee !== undefined
              ? t('wtab.withdraw.historyFee', { fee: amount(a.fee) + ' sat' })
              : t('wtab.history.lightning'),
        )
      : a.recipient
        ? h(
            'span',
            { class: 'wact-note muted clip', title: a.recipient },
            plainName(knownPerson(a.recipient) ?? { pubkey: a.recipient, npub: '', name: '' }),
          )
        : a.redeemed.length
          ? h(
              'span',
              { class: 'wact-note muted' },
              t('wtab.history.redeemed', { n: a.redeemed.length }),
            )
          : null,
  );
}
export function history(list: readonly WalletActivity[], now: number): HTMLElement {
  const rows = [...list].sort((a, b) => b.at - a.at).slice(0, 30);
  return section(
    'wtab.history',
    rows.length
      ? h('ul', { class: 'wacts' }, ...rows.map((a) => activityRow(a, now)))
      : line('wtab.history.empty'),
  );
}
