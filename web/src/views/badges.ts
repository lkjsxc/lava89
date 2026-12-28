// The Badges tab (docs/design.md#badges-tab): NIP-58 badges as the read relays return them, read-only. Everyone shows
// previews of what follows and the reader hold, then recent awards; Following and Yours are the full lists. A pasted
// npub or naddr, a badge or a holder opens a person's badges or one badge inside the tab, with a short way back.
import type { Author, BadgeRow, PersonRow, Row } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { keepReader } from '../shared/keep-reader.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { type BadgeEnv, badgeCard, badgeName } from './badges-card.ts';
import { back, badgeDetail, coverage, heldSections, note, personDetail } from './badges-detail.ts';
import {
  badgesQuery,
  createBadgeFeed,
  isBadgeReference,
  isReference,
  settled,
} from './badges-feed.ts';
import { hubHeader, hubSection, hubTab } from './hub.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const SCOPES = ['recent', 'following', 'mine'] as const;
type Scope = (typeof SCOPES)[number];
/** `typed`: opened from the field, so clearing the field closes it. */
type Step = { readonly k: 'badge' | 'person'; readonly ref: string; readonly typed?: true };
type State = { section?: Scope; text?: string; trail?: Step[] };
const TRAIL = 8; // Steps kept for the way back; older ones are dropped.

function matches(row: BadgeRow, words: string): boolean {
  const text = words.trim().toLowerCase();
  if (!text) return true;
  return [badgeName(row), row.identifier, row.description ?? '', plainName(row.issuer)]
    .join('\n')
    .toLowerCase()
    .includes(text);
}

export function mountBadges(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<State>(env.instance);
  state.trail = (state.trail ?? []).slice(-TRAIL);
  let account = env.engine.me();
  let preview = 3;
  const people = new Map<string, Author>(); // Faces met in this tab, for a person's header; at most 64.
  const save = (): void => saveViewState(env.instance, state);
  const draw = (): void => paint();
  const recent = createBadgeFeed(env, draw);
  const following = createBadgeFeed(env, draw);
  const mine = createBadgeFeed(env, draw);
  const detail = createBadgeFeed(env, draw);
  let who: { ref: string; sub: ReturnType<ViewEnv['engine']['open']>; author?: Author } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const section = (): Scope => (account ? (state.section ?? 'recent') : 'recent');
  const top = (): Step | undefined => state.trail?.at(-1);
  const remember = (a: Author): void => {
    people.delete(a.pubkey);
    people.set(a.pubkey, a);
    if (people.size > 64) people.delete(people.keys().next().value!);
  };
  const c: BadgeEnv = {
    env,
    badge: (row) => push({ k: 'badge', ref: row.address }),
    person: (a) => (remember(a), push({ k: 'person', ref: a.pubkey })),
    scope: () =>
      top()?.k === 'person' || section() === 'mine'
        ? 'holder'
        : section() === 'following'
          ? 'following'
          : 'recent',
  };

  function resolveWho(step: Step | undefined): void {
    const ref = step?.k === 'person' ? step.ref : undefined;
    if (who?.ref === ref) return;
    who?.sub.close();
    who = undefined;
    if (!ref) return;
    const query = /^[0-9a-f]{64}$/i.test(ref)
      ? { source: 'people' as const, authors: [ref.toLowerCase()] }
      : { source: 'people' as const, ref };
    const take = (rows: readonly Row[]): void => {
      const row = rows.find((r): r is PersonRow => r.kind === 'person');
      if (row && who?.ref === ref) (who.author = row.author), remember(row.author), draw();
    };
    const sub = env.engine.open(query, { rows: take, patch: () => sub.window('top', 0, 1) });
    sub.window('top', 0, 1);
    sub.visible(env.visible.get());
    who = { ref, sub };
  }

  /** Opens what the current scope, trail and account need, and closes the rest. */
  function use(): void {
    const me = account;
    const step = top();
    if (step) detail.open(badgesQuery(me, step.ref));
    else detail.close();
    resolveWho(step);
    const s = section();
    if (!step && s === 'recent') recent.open(badgesQuery(me));
    else recent.close();
    if (!step && me && s !== 'mine') following.open(badgesQuery(me, undefined, 'following'));
    else following.close();
    if (!step && me && s !== 'following') mine.open(badgesQuery(me, undefined, 'mine'));
    else mine.close();
  }
  function push(step: Step): void {
    const trail = (state.trail ?? []).filter((s) => s.ref !== step.ref);
    state.trail = [...trail, step].slice(-TRAIL);
    save();
    use();
    paint();
    el.scrollTop = 0;
  }
  function pop(): void {
    state.trail = (state.trail ?? []).slice(0, -1);
    if (!state.trail.length && isReference(input.value)) input.value = state.text = '';
    save();
    use();
    paint();
  }
  function go(scope: Scope): void {
    if (isReference(input.value)) input.value = state.text = '';
    state.section = scope;
    state.trail = [];
    save();
    use();
    paint();
    el.scrollTop = 0;
  }

  const input = h('input', {
    class: 'hub-find',
    type: 'search',
    value: state.text ?? '',
    placeholder: t('badges.find'),
    'aria-label': t('badges.find'),
    spellcheck: false,
  });
  const tabs = SCOPES.map((id) => hubTab(id, `badges.${id}`, () => go(id)));
  const head = hubHeader('badges.scope', tabs);
  const body = h('div', { class: 'badges-main' });

  const words = (): string => (isReference(state.text ?? '') ? '' : (state.text ?? ''));
  const cards = (rows: readonly BadgeRow[]) =>
    rows.filter((r) => matches(r, words())).map((r) => badgeCard(r, c));
  const status = (feed: typeof recent, empty: Parameters<typeof note>[0]): HTMLElement =>
    note(
      feed.state?.phase === 'failed'
        ? 'feed.failed'
        : !settled(feed.state)
          ? 'badges.looking'
          : feed.badges.length
            ? 'badges.noMatch'
            : empty,
      { text: words() },
    );
  /** A preview section on Everyone; it leaves once it settles empty, as the scope tab still offers the list. */
  function previewOf(feed: typeof recent, title: 'following' | 'mine', seen: Set<string>): Node[] {
    const all = feed.badges.filter((r) => matches(r, words()) && r.status !== 'missing');
    if (!all.length && settled(feed.state)) return [];
    const picked = all.slice(0, preview);
    for (const r of picked) seen.add(r.address);
    return [
      hubSection(
        `badges.section.${title}`,
        picked.map((r) => badgeCard(r, c)),
        status(feed, `badges.empty.${title}`),
        all.length ? () => go(title) : undefined,
      ),
    ];
  }
  function front(): Node[] {
    const seen = new Set<string>();
    const previews = account
      ? [...previewOf(following, 'following', seen), ...previewOf(mine, 'mine', seen)]
      : [];
    const rest = recent.badges.filter((r) => !seen.has(r.address));
    return [
      ...previews,
      hubSection('badges.section.recent', cards(rest), status(recent, 'badges.empty.recent')),
      coverage(),
    ];
  }
  function list(): Node[] {
    if (section() === 'mine')
      return [
        ...heldSections(
          mine.badges.filter((r) => matches(r, words())),
          c,
          'badges.empty.mine',
          mine,
        ),
        coverage(),
      ];
    const rows = cards(following.badges);
    return [
      h(
        'section',
        { class: 'hub-section' },
        rows.length
          ? h('div', { class: 'list hub-rows', role: 'list' }, rows)
          : status(following, 'badges.empty.following'),
      ),
      coverage(),
    ];
  }

  let painted = '';
  function paint(): void {
    const s = section();
    for (const tab of tabs) {
      const id = tab.dataset.section;
      tab.hidden = id !== 'recent' && !account;
      tab.classList.toggle('on', id === s);
      tab.setAttribute('aria-selected', String(id === s));
    }
    el.dataset.section = s;
    const step = top();
    let nodes: Node[];
    if (step) {
      const earlier = state.trail?.at(-2);
      const nav = back(earlier ? t('badges.back') : t(`badges.${s}`), pop);
      nodes =
        step.k === 'badge'
          ? badgeDetail(detail, c, nav)
          : personDetail(detail, c, nav, people.get(step.ref.toLowerCase()) ?? who?.author);
    } else nodes = s === 'recent' ? front() : list();
    // Another page starts afresh; the same one redrawn keeps what the reader holds in it.
    const page = JSON.stringify([s, step]);
    const restore = page === painted ? keepReader(body) : undefined;
    painted = page;
    replaceChildren(body, ...nodes);
    restore?.();
  }

  input.addEventListener('input', () => {
    state.text = input.value;
    clearTimeout(timer);
    const text = input.value.trim();
    if (isReference(text))
      timer = setTimeout(() => {
        state.trail = [{ k: isBadgeReference(text) ? 'badge' : 'person', ref: text, typed: true }];
        save();
        use();
        paint();
      }, 250);
    else if (state.trail?.[0]?.typed) {
      state.trail = [];
      use();
    }
    save();
    paint();
  });
  el.classList.add('feed', 'badges', 'hub', 'hub-grid');
  el.tabIndex = -1;
  el.replaceChildren(h('div', { class: 'fslot' }, h('div', { class: 'fbar' }, head, input)), body);
  const resize = new ResizeObserver(([entry]) => {
    const n = !entry
      ? preview
      : entry.contentRect.width < 440
        ? 3
        : entry.contentRect.width <= 820
          ? 2
          : 4;
    if (n !== preview) (preview = n), paint();
  });
  resize.observe(el);
  use();
  paint();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return;
      account = a.active ?? '';
      use();
      paint();
    }),
    env.visible.subscribe((on) => {
      for (const feed of [recent, following, mine, detail]) feed.visible(on);
      who?.sub.visible(on);
    }),
  ];
  return () => {
    for (const off of offs) off();
    clearTimeout(timer);
    resize.disconnect();
    who?.sub.close();
    for (const feed of [recent, following, mine, detail]) feed.close();
  };
}
