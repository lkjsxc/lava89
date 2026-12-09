import { emojiSetQuery, filterEmojiSets } from '../engine/emoji-sets.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createFeed, type Feed, isReference, settled } from './emoji-feed.ts';
import type { Home } from './emoji-tab.ts';
import { setCard } from './emoji-tab-card.ts';
import { hubSection } from './hub.ts';

export function createDiscover(home: Home) {
  const { env, state } = home;
  const recent = createFeed(env, home.draw);
  const used = createFeed(env, home.draw);
  const reference = createFeed(env, home.draw);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let shown = 12;

  const text = (): string => (state.text ?? '').trim();
  const stopLookup = (): void => {
    clearTimeout(timer);
    reference.close();
  };
  function lookup(): void {
    if (!active || !isReference(text())) return;
    reference.open(emojiSetQuery(env.engine.me() || undefined, text()));
  }

  function use(section: string): void {
    active = section === 'discover' || section === 'following' || section === 'mine';
    const me = env.engine.me() || undefined;
    if (active && section !== 'following') recent.open(emojiSetQuery(me));
    else recent.close();
    if (active && me && section !== 'mine')
      used.open(emojiSetQuery(me, undefined, { type: 'usedByFollowing' }));
    else used.close();
    stopLookup();
    lookup();
  }

  function nothing(feed: Feed, empty: 'ecat.empty' | 'ecat.hub.usedEmpty'): HTMLElement {
    return home.note(
      feed.state?.phase === 'failed'
        ? 'feed.failed'
        : !settled(feed.state)
          ? 'feed.loading'
          : feed.rows.length
            ? 'ecat.noMatch'
            : empty,
      { text: text() },
    );
  }
  const more = () =>
    h(
      'button',
      {
        class: 'btn hub-more',
        type: 'button',
        onclick: () => {
          shown += 12;
          home.draw();
        },
      },
      t('note.more'),
    );

  return {
    use,
    saved: () => recent.rows.filter((row) => row.saved),
    search() {
      stopLookup();
      shown = 12;
      if (isReference(text())) timer = setTimeout(lookup, 250);
    },
    lookup(): Node[] | undefined {
      if (!isReference(text())) return;
      if (reference.rows.length)
        return [
          h(
            'div',
            { class: 'list hub-rows' },
            reference.rows.map((row) => setCard(row, home.card)),
          ),
        ];
      const s = reference.state;
      return [
        home.note(
          s?.phase === 'failed'
            ? /invalid/i.test(s.error ?? '')
              ? 'ecat.invalid'
              : 'feed.failed'
            : settled(s)
              ? 'ecat.notFound'
              : 'ecat.looking',
        ),
      ];
    },
    following(preview?: number, seen?: Set<string>): Node[] {
      const all = filterEmojiSets(used.rows, text());
      const picked = all.slice(0, preview ?? shown);
      for (const row of picked) seen?.add(row.address);
      const rows = picked.map((row) => setCard(row, home.card));
      return [
        hubSection(
          'ecat.hub.used',
          rows,
          nothing(used, 'ecat.hub.usedEmpty'),
          preview !== undefined && all.length ? () => home.go('following') : undefined,
        ),
        ...(preview === undefined && all.length > shown ? [more()] : []),
      ];
    },
    /** The open-ended list, without the sets a preview above already shows on the same page. */
    recent(seen?: ReadonlySet<string>): Node[] {
      const found = filterEmojiSets(recent.rows, text());
      const all = seen ? found.filter((row) => !seen.has(row.address)) : found;
      if (found.length && !all.length) return []; // All of it is on screen above; "none yet" would be untrue.
      const rows = all.slice(0, shown).map((row) => setCard(row, home.card));
      return [
        hubSection('ecat.hub.recent', rows, nothing(recent, 'ecat.empty')),
        ...(all.length > shown ? [more()] : []),
      ];
    },
    visible(on: boolean): void {
      for (const feed of [recent, used, reference]) feed.visible(on);
    },
    dispose() {
      use('');
    },
  };
}
