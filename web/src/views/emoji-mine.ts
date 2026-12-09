// Mine: what the reader keeps. Sets they made (every authored set the engine retains, saved or not, with Edit), sets
// they saved from others, and their single emoji. Removing works from here; the picker reads the same list.
import { emojiSetQuery, filterEmojiSets } from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, EmojiRow, EmojiSetRow, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { ability, drawOff } from './can.ts';
import { emojiStatus } from './emoji-edit.ts';
import { createFeed, settled } from './emoji-feed.ts';
import { emojiPicture } from './emoji-preview.ts';
import { createEmojiRemoval } from './emoji-removal.ts';
import type { Home, Part } from './emoji-tab.ts';
import { setCard } from './emoji-tab-card.ts';
import { hubSection } from './hub.ts';
import { watchList } from './lists.ts';

/** A saved set from the account's list, drawn with the same card: it is saved, and that is known. */
const asCard = (row: EmojiSetRow): EmojiDiscoveryRow => ({
  ...row,
  preview: [],
  available: false,
  identifier: row.address.split(':').slice(2).join(':'),
  naddr: null,
  createdAt: 0,
  saved: true,
  membershipKnown: true,
  emojis: [],
  limited: false,
  relays: [],
});

export function createMine(
  home: Home,
  catalog: () => readonly EmojiDiscoveryRow[],
): Part & { preview(n: number, seen?: Set<string>): Node[] } {
  const { env } = home;
  const made = createFeed(env, () => home.draw());
  const status = emojiStatus(env);
  const removal = createEmojiRemoval(env);
  let list: readonly Row[] = [];
  let loaded = false;
  let failed = false;
  let offList: (() => void) | undefined;
  let active = false;
  const me = (): string => env.engine.me();
  const open = (): void => {
    offList?.();
    offList = undefined;
    list = [];
    removal.observe(list, false);
    loaded = failed = false;
    if (!active || !me()) return made.close();
    made.open(emojiSetQuery(me(), undefined, { type: 'mine' }), true);
    offList = watchList(env, 'emoji-list', (rows, done, s) => {
      list = rows;
      loaded = done;
      removal.observe(rows, done);
      failed = s?.phase === 'failed';
      home.draw();
    });
  };
  const single = (row: EmojiRow): HTMLElement => {
    const what = `:${row.code}:`;
    const change = { type: 'emoji', code: row.code, url: row.url, address: row.address } as const;
    const remove = h(
      'button',
      {
        class: 'ecat-x',
        type: 'button',
        'data-f': 'remove',
        title: t('ecat.removeEmoji', { code: what }),
        'aria-label': t('ecat.removeEmoji', { code: what }),
        onclick: () => removal.remove(change, what),
      },
      '×',
    );
    drawOff(remove, ability(env.engine));
    return h(
      'div',
      { class: 'ecat-single' },
      emojiPicture(what, row.url, 'ecat-big'),
      h('span', { class: 'clip', title: what }, what),
      remove,
    );
  };
  function sets(preview?: number, seen?: Set<string>): HTMLElement {
    const authored = new Set(made.rows.map((r) => r.address));
    const saved = list.filter(
      (r): r is EmojiSetRow => r.kind === 'emojiSet' && !authored.has(r.address),
    );
    const available = new Map(catalog().map((row) => [row.address, row]));
    const all = filterEmojiSets(
      [...made.rows, ...saved.map((row) => available.get(row.address) ?? asCard(row))],
      home.state.text ?? '',
    );
    const status = home.note(
      failed || made.state?.phase === 'failed'
        ? 'feed.failed'
        : !loaded || !settled(made.state)
          ? 'feed.loading'
          : 'ecat.hub.yoursEmpty',
    );
    const picked = all.slice(0, preview);
    for (const row of picked) seen?.add(row.address);
    return hubSection(
      'ecat.hub.yours',
      picked.map((row) => setCard(row, home.card)),
      status,
      preview !== undefined && all.length ? () => home.go('mine') : undefined,
    );
  }

  return {
    bar: () => null,
    preview: (n, seen) => [sets(n, seen)],
    body() {
      const singles = list.filter((r): r is EmojiRow => r.kind === 'emoji');
      return [
        sets(),
        hubSection(
          'ecat.mine.single',
          singles.length ? [h('div', { class: 'ecat-singles' }, singles.map(single))] : [],
          home.note(!loaded ? 'feed.loading' : failed ? 'feed.failed' : 'ecat.mine.singleNone'),
        ),
        status.el,
      ];
    },
    start() {
      active = true;
      open();
    },
    stop() {
      active = false;
      open();
    },
    account: open,
    visible: (on) => made.visible(on),
    dispose() {
      removal.dispose();
      active = false;
      offList?.();
      made.close();
      status.dispose();
    },
  };
}
