// Mine: what the reader keeps. Sets they made (every authored set the engine retains, saved or not, with Edit), sets
// they saved from others, and their single emoji. Removing works from here; the picker reads the same list.
import { emojiSetQuery, filterEmojiSets } from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, EmojiRow, EmojiSetRow, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { ability, drawOff } from './can.ts';
import { editEmoji, emojiStatus } from './emoji-edit.ts';
import { createFeed, settled } from './emoji-feed.ts';
import { emojiPicture } from './emoji-preview.ts';
import type { Home, Part } from './emoji-tab.ts';
import { setCard } from './emoji-tab-card.ts';
import { hubSection } from './hub.ts';
import { watchList } from './lists.ts';
import { toast } from './parts.ts';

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
): Part & { preview(n: number): Node[] } {
  const { env } = home;
  const made = createFeed(env, () => home.draw());
  const status = emojiStatus(env);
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
    loaded = failed = false;
    if (!active || !me()) return made.close();
    made.open(emojiSetQuery(me(), undefined, { type: 'mine' }), true);
    offList = watchList(env, 'emoji-list', (rows, done, s) => {
      list = rows;
      loaded = done;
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
        onclick: () => {
          const as = me();
          void editEmoji(env, change, false, () =>
            toast(env.layer, t('emoji.removed', { what }), () => {
              if (me() === as) void editEmoji(env, change, true);
            }),
          );
        },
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
  function sets(preview?: number): HTMLElement {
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
    return hubSection(
      'ecat.hub.yours',
      all.slice(0, preview).map((row) => setCard(row, home.card)),
      status,
      preview !== undefined && all.length ? () => home.go('mine') : undefined,
    );
  }

  return {
    bar: () => null,
    preview: (n) => [sets(n)],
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
      active = false;
      offList?.();
      made.close();
      status.dispose();
    },
  };
}
