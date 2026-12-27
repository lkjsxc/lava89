// The Zaps tab's head: whose zaps (scope tabs), the total of the listed zaps, who received the most of them, what
// is listed (provider-confirmed zaps only), and how many unconfirmed receipts were left out. The rows themselves are an ordinary feed (`feed.ts`), so arrivals hold the reading
// position as in any list.
import type { Author, Query, Row, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { avatar } from './avatars.ts';
import { hubHeader, hubTab } from './hub.ts';
import { displayName, how, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export const ZAPS_SINCE = 32;
const SCOPES = ['global', 'following', 'me'] as const;
type Scope = (typeof SCOPES)[number];
const LABEL: Record<Scope, Key> = {
  global: 'zaps.global',
  following: 'zaps.following',
  me: 'zaps.me',
};

const sats = (msat: bigint): string => new Intl.NumberFormat(getLang()).format(msat / 1000n);

/** Verified zaps only. Exact: millisatoshis are summed as integers, sats rounded down once at the end. */
export function zapTotal(rows: readonly Row[]): { count: number; sats: string } {
  let msat = 0n;
  let count = 0;
  for (const row of rows)
    if (row.kind === 'zap' && !row.unverified) {
      msat += BigInt(row.amountMsat);
      count++;
    }
  return { count, sats: sats(msat) };
}

export type ZapLeader = { readonly author: Author; readonly msat: bigint; readonly count: number };

/** Recipients of the listed zaps, most sats first; ties go to more zaps, then to whoever was zapped most recently.
 * Only the loaded rows count: this ranks what the reader is looking at, never all of Nostr. */
export function zapBoard(rows: readonly Row[], limit = 5): ZapLeader[] {
  const by = new Map<string, { author: Author; msat: bigint; count: number; at: number }>();
  for (const row of rows) {
    if (row.kind !== 'zap' || row.unverified) continue;
    const seen = by.get(row.recipient.pubkey);
    const msat = BigInt(row.amountMsat);
    if (!seen) by.set(row.recipient.pubkey, { author: row.recipient, msat, count: 1, at: row.at });
    else {
      seen.msat += msat;
      seen.count++;
      // Rows come newest first; the newest row carries the freshest name and face.
      if (row.at > seen.at) Object.assign(seen, { author: row.recipient, at: row.at });
    }
  }
  return [...by.values()]
    .sort((a, b) =>
      a.msat !== b.msat ? (b.msat > a.msat ? 1 : -1) : b.count - a.count || b.at - a.at,
    )
    .slice(0, limit)
    .map(({ author, msat, count }) => ({ author, msat, count }));
}

function leaderButton(rank: number, l: ZapLeader, env: ViewEnv): HTMLButtonElement {
  const name = plainName(l.author);
  const amount = sats(l.msat);
  const go = (e: MouseEvent): void =>
    env.open('profile', { pubkey: l.author.pubkey, title: name }, how(e));
  return h(
    'button',
    {
      class: 'zflow-leader',
      type: 'button',
      title: t('zaps.board.person', { name, count: l.count, amount }),
      onclick: (e) => go(e as MouseEvent),
      onauxclick: (e) => void ((e as MouseEvent).button === 1 && go(e as MouseEvent)),
    },
    h('span', { class: 'zflow-rank faint' }, String(rank)),
    avatar(l.author, 'av xs'),
    h('span', { class: 'zflow-leader-name', dir: 'auto' }, displayName(l.author)),
    h('span', { class: 'zflow-leader-sats' }, amount),
  );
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
  // Hidden while nothing is listed: a ranking of no zaps has nothing to say.
  const board = h('div', {
    class: 'zflow-board',
    role: 'group',
    'aria-label': t('zaps.board'),
    hidden: true,
  });
  let ranked = '';
  const rank = (rows: readonly Row[]): void => {
    const leaders = zapBoard(rows);
    const key = leaders
      .map((l) => [l.author.pubkey, l.msat, l.count, l.author.name, l.author.picture].join(' '))
      .join('\n');
    if (key === ranked) return; // arrivals that change no place leave the line alone
    ranked = key;
    board.hidden = leaders.length === 0;
    board.replaceChildren(
      h('span', { class: 'zflow-board-label faint', title: t('zaps.board.hint') }, t('zaps.board')),
      ...leaders.map((l, i) => leaderButton(i + 1, l, o.env)),
    );
  };
  // Hidden at zero: no receipt was left out, so there is nothing to account for.
  const unconfirmed = h('span', {
    class: 'zflow-unconfirmed',
    title: t('zaps.unconfirmed.hint'),
    hidden: true,
  });
  const head = h(
    'div',
    { class: 'zflow-head' },
    hubHeader('zaps.scope', tabs, total),
    board,
    h('p', { class: 'zflow-basis faint' }, t('zaps.basis'), unconfirmed),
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
      rank(rows);
    },
    status(s: SubState): void {
      const count = s.zapEvidence?.unverified ?? 0;
      unconfirmed.hidden = count === 0;
      unconfirmed.textContent = count
        ? t('zaps.unconfirmed', { count: new Intl.NumberFormat(getLang()).format(count) })
        : '';
    },
    query: (): Partial<Query> => ({ show: scope() }),
    dispose(): void {
      offAccounts();
      head.remove();
    },
  };
}
