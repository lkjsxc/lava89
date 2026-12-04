// What the Wallet tab draws from one `WalletState`: balances per mint and unit, the public Nutzap receiving info,
// history. Pure drawing: it opens nothing, sends nothing, and the state it is given never holds a secret or a proof.
import type {
  WalletActivity,
  WalletIncoming,
  WalletMint,
  WalletState,
} from '../engine/wallet-types.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { avatar, displayName, plainName } from './parts.ts';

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
  const units = new Map<string, { sum: number; checked: number; skipped: number }>();
  for (const m of mints) {
    const u = units.get(m.unit) ?? { sum: 0, checked: 0, skipped: 0 };
    if (m.verification === 'verified') {
      u.sum += m.available;
      u.checked++;
    } else u.skipped++;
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
          h('b', null, u.checked ? amount(u.sum) : DASH),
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
function activityTime(at: number, now: number): HTMLElement {
  return h(
    'time',
    { class: 'wact-at muted', datetime: new Date(at).toISOString(), title: fullTime(at) },
    dayOf(at) === dayOf(now) ? clockOf(at) : `${dayOf(at)} ${clockOf(at)}`,
  );
}
function activityRow(a: WalletActivity, now: number): HTMLElement {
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
    activityTime(a.at, now),
    a.method === 'lightning'
      ? h(
          'span',
          { class: 'wact-note muted' },
          a.status === 'pending'
            ? t('wtab.withdraw.historyPending')
            : a.fee !== undefined
              ? t('wtab.withdraw.historyFee', { fee: `${amount(a.fee)} sat` })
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
export const walletIncomingAuthor = (row: WalletIncoming) =>
  knownPerson(row.sender) ?? row.author ?? { pubkey: row.sender, npub: '', name: '' };

function incomingActivity(a: WalletIncoming, now: number): HTMLElement {
  const author = walletIncomingAuthor(a);
  return h(
    'li',
    { class: 'wact wact-in', 'data-wallet-activity': a.event },
    h(
      'span',
      { class: 'wincoming-person' },
      avatar(author, 'av sm'),
      h('span', { class: 'clip' }, ...displayName(author)),
    ),
    h('b', { class: 'wact-amount' }, `+${amount(a.amount)} ${a.unit}`),
    activityTime(a.at, now),
    h(
      'span',
      { class: 'wact-note muted' },
      t(
        a.phase === 'unverified'
          ? 'wtab.hub.unclaimed'
          : a.phase === 'pending'
            ? 'wtab.receive.pending'
            : 'wtab.receive.redeemed',
      ),
    ),
  );
}

export function history(
  list: readonly WalletActivity[],
  now: number,
  nutzaps: readonly WalletIncoming[] = [],
): HTMLElement {
  const credited = new Map(nutzaps.map((zap) => [zap.event, zap]));
  const shown = new Set(list.flatMap((entry) => entry.redeemed));
  const rows = [...list, ...nutzaps.filter((zap) => !shown.has(zap.event))]
    .sort((a, b) => b.at - a.at)
    .slice(0, 30)
    .map((entry) => {
      if ('event' in entry) return incomingActivity(entry, now);
      const zap = entry.redeemed.length === 1 ? credited.get(entry.redeemed[0]!) : undefined;
      return zap
        ? incomingActivity({ ...zap, at: entry.at, phase: 'redeemed' }, now)
        : activityRow(entry, now);
    });
  return section(
    'wtab.history',
    rows.length ? h('ul', { class: 'wacts list hub-rows' }, rows) : line('wtab.history.empty'),
  );
}
