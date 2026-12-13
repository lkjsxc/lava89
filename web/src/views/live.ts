// The Live tab: NIP-53 live streams the reader's read relays carry, in the engine's order: on air now, planned,
// then those that still say live or planned but went quiet for over an hour, then ended ones. One faint line says
// the list is the relays', not all of Nostr. A press opens the stream as a tab in the same tile.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { LiveRow, Row, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { subscribeDrawingSettings } from '../shared/settings.ts';
import { mountFeed } from './feed.ts';
import { gated } from './gated.ts';
import { type Keyed, reconcile } from './lists.ts';
import { LIVE_SINCE, liveBadge, liveFacts, liveThumb, liveTitle } from './live-parts.ts';
import { faceButton, how, nameButton } from './parts.ts';
import type { ViewDef, ViewEnv } from './registry.ts';

type State = LiveRow['state'];
type Head = {
  readonly kind: 'head';
  readonly key: string;
  readonly state: State;
  readonly none?: true;
};
type Line = LiveRow | Head;
const SECTION: Record<State, Key> = {
  live: 'live.section.live',
  planned: 'live.section.planned',
  quiet: 'live.section.quiet',
  ended: 'live.section.ended',
};
const ORDER: readonly State[] = ['live', 'planned', 'quiet', 'ended'];

/** Section heads between the engine's rows; "Live now" stands even when empty, so the reader is told so. */
export function liveLines(rows: readonly Row[]): Line[] {
  const all = rows.filter((r): r is LiveRow => r.kind === 'live');
  if (!all.length) return [];
  const lines: Line[] = [];
  for (const state of ORDER) {
    const part = all.filter((r) => r.state === state);
    if (part.length || state === 'live')
      lines.push(
        { kind: 'head', key: `head:${state}`, state, ...(part.length ? {} : { none: true }) },
        ...part,
      );
  }
  return lines;
}

function mountLive(el: HTMLElement, env: ViewEnv): () => void {
  let sub: Subscription | undefined;
  let rows: readonly Row[] = [];
  let phase: SubState['phase'] = 'cache';
  let account = env.engine.me();
  const releases = new Map<string, () => void>(); // bound: the drawn rows' pictures
  const goTo = (r: LiveRow, e?: MouseEvent): void =>
    env.open('stream', { id: r.address, title: liveTitle(r) }, e ? how(e) : undefined);
  const head = (l: Head): HTMLElement =>
    h(
      'div',
      { class: `lhead ${l.state}` },
      h('h3', null, t(SECTION[l.state])),
      l.state === 'quiet' ? h('p', { class: 'faint' }, t('live.section.quiet.hint')) : null,
      l.none ? h('p', { class: 'muted' }, t('live.nothingOnAir')) : null,
    );
  const render = (l: Line): HTMLElement => {
    if (l.kind === 'head') return head(l);
    releases.get(l.key)?.();
    const thumb = liveThumb(l, 'sm');
    releases.set(l.key, thumb.release);
    const badge = liveBadge(l);
    if (badge) thumb.el.append(badge);
    const row = h(
      'div',
      { class: `lrow ${l.state}`, tabindex: 0, role: 'link', 'data-f': 'open' },
      thumb.el,
      h(
        'div',
        { class: 'lmain' },
        h('div', { class: 'ltitle', dir: 'auto', title: liveTitle(l) }, liveTitle(l)),
        h('div', { class: 'lhost' }, faceButton(l.host, env, 'av sm'), nameButton(l.host, env)),
        liveFacts(l, env),
      ),
    );
    row.addEventListener('click', (e) => {
      if (!(e.target as Element).closest('button, a')) goTo(l, e);
    });
    row.addEventListener('auxclick', (e) => {
      if (e.button === 1 && !(e.target as Element).closest('button, a')) goTo(l, e);
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === row) e.preventDefault(), goTo(l);
    });
    return row;
  };
  const list = h('div', { class: 'list llist' });
  const cache: Keyed = new Map(); // bound: the rows of this subscription and four section heads
  const status = h('div', { class: 'fstate muted' });
  const draw = (): void => {
    const lines = liveLines(rows);
    reconcile(list, cache, lines, render);
    for (const [key, release] of releases) if (!cache.has(key)) release(), releases.delete(key);
    status.textContent = lines.length
      ? ''
      : phase === 'failed'
        ? t('feed.failed')
        : phase === 'cache'
          ? t('feed.loading')
          : t('live.empty');
  };
  const open = (): void => {
    sub?.close();
    rows = [];
    phase = 'cache';
    draw();
    sub = env.engine.open(
      { source: 'live', account: account || undefined },
      {
        rows: (r) => ((rows = r), draw()),
        state: (s) => ((phase = s.phase), draw()),
        patch: (ops) => ((rows = applyOps(rows, ops)), draw()),
      },
    );
    sub.window('top', 0, 200);
    sub.visible(env.visible.get());
  };
  el.classList.add('feed', 'lives');
  el.tabIndex = -1;
  el.replaceChildren(h('p', { class: 'lscope faint' }, t('live.scope')), list, status);
  open();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return;
      account = a.active ?? '';
      cache.clear();
      open();
    }),
    env.visible.subscribe((on) => sub?.visible(on)),
    subscribeDrawingSettings(env.settings, () => (cache.clear(), draw())),
  ];
  return () => {
    for (const off of offs) off();
    sub?.close();
    for (const release of releases.values()) release();
    releases.clear();
  };
}

const liveView: ViewDef = {
  id: 'live',
  share: 'own',
  title: 'view.live',
  hint: 'view.live.hint',
  launch: true,
  aliases: 'live stream streams broadcast nip53 zap.stream ライブ 配信 生放送',
  since: LIVE_SINCE,
  mount: gated(LIVE_SINCE, 'live.unsupported', mountLive),
};

/** One stream and its chat: an ordinary feed of the `stream` source, headed by the player (live-desk.ts). */
const streamView: ViewDef = {
  id: 'stream',
  share: 'unsupported',
  title: 'view.stream',
  hint: 'view.stream.hint',
  launch: false,
  since: LIVE_SINCE,
  mount: gated(LIVE_SINCE, 'live.unsupported', (el, env) => mountFeed(el, env, 'stream')),
};

/** The directory tab and the stream tab it opens, registered together. */
export const liveViews: readonly ViewDef[] = [liveView, streamView];
