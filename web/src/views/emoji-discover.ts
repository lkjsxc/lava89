// Discover: public emoji sets in three views, each its own engine query: Recent (the newest sets seen), By creator
// (who made the sets seen, most sets first; one creator's sets on a press) and Following (sets by people the reader
// follows). The search field filters what is shown, and a pasted naddr or `30030:` address looks that set up.
import { emojiSetCreators, emojiSetQuery, filterEmojiSets } from '../engine/emoji-sets.ts';
import type { Author, EmojiDiscoveryRow, Query } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createFeed, isReference, settled } from './emoji-feed.ts';
import { emojiPicture } from './emoji-preview.ts';
import type { Home, Mode, Part } from './emoji-tab.ts';
import { setCard } from './emoji-tab-card.ts';
import { avatar, nameButton, plainName } from './parts.ts';

const MODES: readonly Mode[] = ['recent', 'creators', 'following'];

export function createDiscover(home: Home): Part {
  const { env, state } = home;
  const feed = createFeed(env, () => home.draw());
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = (): string => (state.text ?? '').trim();
  const lookup = (): boolean => isReference(text());
  const mode = (): Mode => (MODES.includes(state.mode as Mode) ? (state.mode as Mode) : 'recent');
  const me = (): string | undefined => env.engine.me() || undefined;
  const query = (): Query | undefined => {
    if (lookup()) return emojiSetQuery(me(), text());
    if (mode() === 'following')
      return me() ? emojiSetQuery(me(), undefined, { type: 'following' }) : undefined;
    if (mode() === 'creators' && state.creator)
      return emojiSetQuery(me(), undefined, { type: 'author', pubkey: state.creator });
    return emojiSetQuery(me());
  };
  const reopen = (fresh = false): void => {
    if (!active) return;
    const q = query();
    if (q) feed.open(q, fresh);
    else feed.close(); // Following needs an account: signed out there is nothing to ask for.
  };
  const input = h('input', {
    type: 'search',
    value: state.text ?? '',
    placeholder: t('ecat.find'),
    'aria-label': t('ecat.find'),
    spellcheck: false,
  });
  input.addEventListener('input', () => {
    state.text = input.value;
    home.save();
    clearTimeout(timer);
    // Local search is immediate; a pasted address asks the relays once, after typing stops.
    timer = setTimeout(reopen, 250);
    if (!lookup()) home.draw();
  });
  const choose = (next: Mode): void => {
    state.mode = next;
    state.creator = undefined;
    home.save();
    reopen();
    home.draw();
  };
  const modes = h(
    'div',
    { class: 'seg-ctl ecat-modes', role: 'group', 'aria-label': t('ecat.filter') },
    MODES.map((m) =>
      h(
        'button',
        { class: 'chip', type: 'button', 'data-mode': m, onclick: () => choose(m) },
        t(`ecat.mode.${m}`),
      ),
    ),
  );
  const scope = h('p', { class: 'ecat-scope muted' });
  const bar = h('div', { class: 'ecat-find' }, input, modes, scope);

  const cards = (rows: readonly EmojiDiscoveryRow[]): Node[] => {
    const shown = filterEmojiSets(rows, text());
    if (shown.length) return shown.map((row) => setCard(row, home.card));
    if (feed.state?.phase === 'failed' && !rows.length) return [home.note('feed.failed')];
    if (!rows.length)
      return [
        home.note(
          !settled(feed.state)
            ? 'feed.loading'
            : mode() === 'following'
              ? 'ecat.following.empty'
              : state.creator
                ? 'ecat.creator.empty'
                : 'ecat.empty',
        ),
      ];
    return [home.note('ecat.noMatch', { text: text() })];
  };
  const creatorRow = (
    author: Author,
    count: number,
    rows: readonly EmojiDiscoveryRow[],
  ): HTMLElement => {
    const pictures = rows
      .filter((r) => r.author.pubkey === author.pubkey)
      .flatMap((r) => r.preview)
      .slice(0, 6);
    return h(
      'button',
      {
        class: 'ecat-creator',
        type: 'button',
        'data-f': 'creator',
        onclick: () => {
          state.creator = author.pubkey;
          home.save();
          reopen();
          home.draw();
        },
      },
      avatar(author, 'av'),
      h(
        'span',
        { class: 'ecat-creator-text' },
        h('b', { class: 'clip' }, plainName(author)),
        h('span', { class: 'muted' }, t(count === 1 ? 'ecat.sets1' : 'ecat.sets', { n: count })),
      ),
      h(
        'span',
        { class: 'ecat-strip ecat-creator-strip' },
        pictures.map((e) => emojiPicture(`:${e.code}:`, e.url, 'ecat-pic')),
      ),
      h('span', { class: 'ecat-chev', 'aria-hidden': 'true' }, '›'),
    );
  };
  const creators = (): Node[] => {
    const words = text().toLowerCase();
    const all = emojiSetCreators(feed.rows);
    const shown = all.filter(({ author }) =>
      [plainName(author), author.npub, author.nip05 ?? '', author.pubkey].some((f) =>
        f.toLowerCase().includes(words),
      ),
    );
    if (shown.length) return shown.map(({ author, count }) => creatorRow(author, count, feed.rows));
    if (feed.state?.phase === 'failed' && !all.length) return [home.note('feed.failed')];
    if (!all.length) return [home.note(settled(feed.state) ? 'ecat.empty' : 'feed.loading')];
    return [home.note('ecat.noCreator', { text: text() })];
  };
  const creatorHead = (pubkey: string): HTMLElement => {
    const author = feed.rows[0]?.author;
    const back = h(
      'button',
      { class: 'lnk ecat-back', type: 'button', onclick: () => choose('creators') },
      `‹ ${t('ecat.back.creators')}`,
    );
    return h(
      'div',
      { class: 'ecat-creator-head' },
      back,
      author && author.pubkey === pubkey
        ? h(
            'div',
            { class: 'ecat-head' },
            avatar(author, 'av'),
            h(
              'div',
              { class: 'ecat-title' },
              nameButton(author, env, 'name ecat-name'),
              h(
                'span',
                { class: 'muted' },
                t(feed.rows.length === 1 ? 'ecat.sets1' : 'ecat.sets', { n: feed.rows.length }),
              ),
            ),
          )
        : null,
    );
  };
  const lookupBody = (): Node[] => {
    const s = feed.state;
    if (feed.rows.length) return feed.rows.map((row) => setCard(row, home.card));
    if (s?.phase === 'failed')
      return [home.note(/invalid/i.test(s.error ?? '') ? 'ecat.invalid' : 'feed.failed')];
    return [home.note(settled(s) ? 'ecat.notFound' : 'ecat.looking')];
  };
  return {
    bar() {
      if (input.value !== (state.text ?? '')) input.value = state.text ?? '';
      for (const b of modes.children) {
        const on = (b as HTMLElement).dataset.mode === mode();
        b.className = on ? 'chip on' : 'chip';
        b.setAttribute('aria-pressed', String(on));
      }
      modes.hidden = lookup();
      scope.textContent = lookup() ? t('ecat.scope') : t(`ecat.scope.${mode()}`);
      return bar;
    },
    body() {
      if (lookup()) return lookupBody();
      if (mode() === 'following' && !me()) return [home.note('ecat.following.out')];
      if (mode() === 'creators' && state.creator)
        return [creatorHead(state.creator), ...cards(feed.rows)];
      if (mode() === 'creators') return creators();
      return cards(feed.rows);
    },
    start() {
      active = true;
      reopen();
    },
    stop() {
      active = false;
      clearTimeout(timer);
      feed.close();
    },
    account: () => reopen(true),
    visible: (on) => feed.visible(on),
    dispose() {
      clearTimeout(timer);
      feed.close();
    },
  };
}
