// The Zaps tab's head: whose zaps (scope tabs), the total of the listed zaps, and what an amount is based on.
// The rows themselves are an ordinary feed (`feed.ts`), so arrivals hold the reading position as in any list.
import type { Query, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewEnv } from './registry.ts';

export const ZAPS_SINCE = 32;
const SCOPES = ['global', 'following', 'me'] as const;
type Scope = (typeof SCOPES)[number];
const LABEL: Record<Scope, Key> = {
  global: 'zaps.global',
  following: 'zaps.following',
  me: 'zaps.me',
};

/** Exact: millisatoshis are summed as integers, sats rounded down once at the end. */
export function zapTotal(rows: readonly Row[]): { count: number; sats: string } {
  let msat = 0n;
  let count = 0;
  for (const row of rows)
    if (row.kind === 'zap') {
      msat += BigInt(row.amountMsat);
      count++;
    }
  return { count, sats: new Intl.NumberFormat(getLang()).format(msat / 1000n) };
}

export function mountZapFlowHead(o: {
  env: ViewEnv;
  state: { show?: string };
  save(): void;
  reopen(): void;
  slot: HTMLElement;
}) {
  const signedIn = (): boolean => Boolean(o.env.engine.me());
  // A visitor has no follows and no zaps of their own: only Everyone applies.
  const scope = (): Scope => {
    const chosen = SCOPES.find((s) => s === o.state.show) ?? 'global';
    return signedIn() ? chosen : 'global';
  };
  const tabs = SCOPES.map((id) =>
    hubTab(id, LABEL[id], () => {
      if (scope() === id) return;
      o.state.show = id;
      o.save();
      paint();
      o.reopen();
    }),
  );
  const total = h('span', { class: 'zflow-total muted', title: t('zaps.total.hint') });
  const head = h(
    'div',
    { class: 'zflow-head' },
    hubHeader('zaps.scope', tabs, total),
    h('p', { class: 'zflow-basis faint' }, t('zaps.basis')),
  );
  const paint = (): void => {
    const current = scope();
    for (const tab of tabs) {
      const on = tab.dataset.section === current;
      tab.hidden = !signedIn() && tab.dataset.section !== 'global';
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    }
  };
  paint();
  o.slot.append(head);
  const offAccounts = o.env.engine.accounts.subscribe(paint);
  return {
    seat(_header: HTMLElement | undefined, _row: Row | undefined, rows: readonly Row[] = []): void {
      const sum = zapTotal(rows);
      total.textContent = sum.count ? t('zaps.total', { count: sum.count, amount: sum.sats }) : '';
    },
    query: (): Partial<Query> => ({ show: scope() }),
    dispose(): void {
      offAccounts();
      head.remove();
    },
  };
}
