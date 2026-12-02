// Mine: what the reader keeps. Sets they made (every authored set the engine retains, saved or not, with Edit), sets
// they saved from others, and their single emoji. Removing works from here; the picker reads the same list.
import { emojiSetQuery } from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, EmojiRow, EmojiSetRow, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { ability, drawOff } from './can.ts';
import { editEmoji, emojiStatus } from './emoji-edit.ts';
import { createFeed, settled } from './emoji-feed.ts';
import { emojiPicture } from './emoji-preview.ts';
import type { Home, Part } from './emoji-tab.ts';
import { setCard } from './emoji-tab-card.ts';
import { watchList } from './lists.ts';
import { toast } from './parts.ts';

/** A saved set from the account's list, drawn with the same card: it is saved, and that is known. */
const asCard = (row: EmojiSetRow): EmojiDiscoveryRow => ({
  ...row,
  identifier: row.address.split(':').slice(2).join(':'),
  naddr: null,
  createdAt: 0,
  saved: true,
  membershipKnown: true,
  emojis: row.preview,
  limited: false,
  relays: [],
});

export function createMine(home: Home): Part {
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
  const heading = (key: Key, n: number | null, ...extra: Node[]): HTMLElement =>
    h(
      'div',
      { class: 'ecat-section-head' },
      h('h3', null, t(key)),
      n === null ? null : h('span', { class: 'muted' }, String(n)),
      ...extra,
    );
  const action = (key: Key, run: () => void): HTMLElement =>
    h('button', { class: 'btn ecat-section-act', type: 'button', onclick: run }, t(key));
  const pending = (s: boolean, failedNow: boolean, empty: Key): HTMLElement =>
    home.note(failedNow ? 'feed.failed' : s ? empty : 'feed.loading');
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
  return {
    bar: () => null,
    body() {
      if (!me())
        return [
          h(
            'div',
            { class: 'ecat-empty' },
            h('p', { class: 'muted' }, t('ecat.mine.out')),
            h(
              'button',
              { class: 'btn primary', type: 'button', onclick: () => env.open('account') },
              t('bar.signedOut'),
            ),
          ),
        ];
      const authored = new Set(made.rows.map((r) => r.address));
      const saved = list.filter(
        (r): r is EmojiSetRow => r.kind === 'emojiSet' && !authored.has(r.address),
      );
      const singles = list.filter((r): r is EmojiRow => r.kind === 'emoji');
      const out: Node[] = [
        heading(
          'ecat.mine.made',
          made.rows.length,
          action('ecat.newSet', () => home.go('create')),
        ),
      ];
      if (made.rows.length) out.push(...made.rows.map((row) => setCard(row, home.card)));
      else if (made.state?.phase === 'failed') out.push(home.note('feed.failed'));
      else out.push(home.note(settled(made.state) ? 'ecat.mine.madeNone' : 'feed.loading'));
      out.push(
        heading(
          'ecat.mine.saved',
          loaded ? saved.length : null,
          action('ecat.findSets', () => home.go('discover')),
        ),
      );
      if (saved.length) out.push(...saved.map((row) => setCard(asCard(row), home.card)));
      else out.push(pending(loaded, failed && !list.length, 'ecat.mine.savedNone'));
      out.push(heading('ecat.mine.single', loaded ? singles.length : null));
      if (singles.length) out.push(h('div', { class: 'ecat-singles' }, singles.map(single)));
      else out.push(pending(loaded, failed && !list.length, 'ecat.mine.singleNone'));
      out.push(status.el);
      return out;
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
