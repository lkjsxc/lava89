import type { NoteRow, Query } from '../engine/protocol.ts';
import { h, syncChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { createRowList } from './feed-draw.ts';
import {
  createArticleDefault,
  createArticlePickAuthors,
  createFollowedArticles,
} from './followed-articles.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewEnv } from './registry.ts';
import { createDraftList } from './write-drafts.ts';
import { type ArticleDraft, recorded } from './write-store.ts';

export type Section = 'followed' | 'everyone' | 'yours';
const SCOPES: readonly Section[] = ['followed', 'everyone', 'yours'];

function matching(text: string, fields: string[]): boolean {
  const hay = fields.join(' ').toLowerCase();
  const words = text.toLowerCase().split(/\s+/);
  return words.every((word) => !word || hay.includes(word));
}

export function mountArticlesHome(
  el: HTMLElement,
  env: ViewEnv,
  go: {
    section?: Section;
    search: string;
    find(text: string): void;
    write(draft?: ArticleDraft): void;
    chose(section: Section): void;
  },
): () => void {
  let preference = SCOPES.includes(go.section as Section) ? go.section : undefined;
  let search = go.search;
  let topic = '';
  let allPicks = false;
  let topics: readonly string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let account = env.engine.me();
  let picks: readonly NoteRow[] = [];
  let pendingPicks = false;
  let failedPicks = false;
  let releasePicks: (() => void) | undefined;
  let picksGeneration = 0;
  let preview = 3;
  const defaults = createArticleDefault(env, el, () => activate());
  const scope = (): Section => (account ? (preference ?? defaults.scope()) : 'everyone');
  const list = h('div', { class: 'list hub-rows' });
  const main = createFollowedArticles(el, list, env, () => draw());
  const pickedList = h('div', { class: 'list hub-rows' });
  const picked = createRowList(pickedList, env, false);
  const pickAuthors = createArticlePickAuthors(env, el, () => draw());
  const picksStatus = h('div', { class: 'fstate muted', role: 'status' });
  const status = h('div', { class: 'fstate muted', role: 'status' });
  const heading = (key: Key): HTMLElement =>
    h('div', { class: 'hub-section-head' }, h('h3', null, t(key)));
  const picksMore = h(
    'button',
    {
      class: 'lnk',
      type: 'button',
      onclick: () => {
        allPicks = !allPicks;
        main.open(query());
        draw();
        el.scrollTop = 0;
      },
    },
    t('napplets.seeAll'),
  );
  const picksHeading = heading('articles.picks');
  picksHeading.append(picksMore);
  const picksSection = h(
    'section',
    { class: 'hub-section' },
    picksHeading,
    pickedList,
    picksStatus,
  );
  const authors = heading('articles.byFollows');
  const topicsBar = h('div', {
    class: 'ahome-topics',
    role: 'group',
    'aria-label': t('articles.topics'),
  });
  const body = h('div', { class: 'ahome-body' });
  const drafts = createDraftList(
    env,
    (draft) => go.write(draft),
    (d) =>
      !!account &&
      (!d.as || d.as === account) &&
      matching(search, [d.title, d.summary, d.body, d.topics]),
  );
  const tabs = SCOPES.map((id) => hubTab(id, `articles.${id}`, () => choose(id)));
  const input = h('input', {
    class: 'hub-find',
    type: 'search',
    spellcheck: false,
    value: search,
    placeholder: t('articles.search'),
    'aria-label': t('articles.search'),
  });
  const write = h(
    'button',
    {
      class: 'btn primary hub-primary',
      type: 'button',
      onclick: () => (account ? go.write() : env.open('login')),
    },
    t('articles.write'),
  );
  const header = hubHeader('view.articles', tabs, write);
  function query(): Query | undefined {
    const text = search.trim() || undefined;
    switch (scope()) {
      case 'followed':
        return allPicks ? undefined : { source: 'home', account, show: 'articles', text };
      case 'yours':
        return { source: 'profile', account, pubkey: account, show: 'articles', text };
      case 'everyone':
        return {
          source: topic ? 'hashtag' : text ? 'search' : 'global',
          account: account || undefined,
          show: 'articles',
          tag: topic || undefined,
          text,
        };
    }
  }
  function refreshPicks(): void {
    const gen = ++picksGeneration;
    releasePicks?.();
    releasePicks = undefined;
    const active = scope() === 'followed' && !!account && env.visible.get();
    if (!active) return pickAuthors.show([]);
    pickAuthors.show(picks);
    const activity = env.engine.activity;
    if (!activity) {
      pendingPicks = false;
      return;
    }
    pendingPicks = true;
    releasePicks = activity.watch(
      { kind: 'article-picks', account, limit: 40, fetch: true },
      (result) => {
        if (gen !== picksGeneration) return;
        picks = result.rows.filter((r): r is NoteRow => r.kind === 'note' && !!r.article);
        pickAuthors.show(picks);
        pendingPicks = result.pending;
        failedPicks = !!result.failed;
        draw();
      },
    );
  }
  function activate(): void {
    main.open(query());
    refreshPicks();
    draw();
  }
  function choose(id: Section): void {
    allPicks = false;
    preference = id;
    defaults.follow('');
    go.chose(id);
    if (id !== 'everyone') topic = '';
    activate();
    el.scrollTop = 0;
  }
  function drawTopics(): void {
    if (!topic && main.rows().length)
      topics = [...new Set(main.rows().flatMap((r) => r.article?.topics ?? []))].slice(0, 12);
    if (!topics.length) return syncChildren(topicsBar, []);
    const keys = ['', ...topics];
    syncChildren(
      topicsBar,
      keys.map((key) =>
        h(
          'button',
          {
            class: key === topic ? 'chip on' : 'chip',
            type: 'button',
            'aria-pressed': key === topic,
            onclick: () => {
              topic = key;
              main.open(query());
              draw();
            },
          },
          key ? `#${key}` : t('articles.allTopics'),
        ),
      ),
    );
  }
  function draw(): void {
    const current = scope();
    write.textContent = t(account ? 'articles.write' : 'articles.signInWrite');
    for (const tab of tabs) {
      const id = tab.dataset.section;
      const on = id === current;
      tab.hidden = !account && id !== 'everyone';
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    }
    if (current === 'followed') {
      const rows = picks
        .map(pickAuthors.withAuthor)
        .filter((row) =>
          matching(search, [
            row.article?.title ?? '',
            row.article?.summary ?? '',
            ...(row.article?.topics ?? []),
            row.author.name,
          ]),
        );
      picked.draw(allPicks ? rows : rows.slice(0, preview));
      picksMore.hidden = !allPicks && rows.length <= preview;
      picksMore.textContent = allPicks ? `‹ ${t('articles.followed')}` : t('napplets.seeAll');
      picksStatus.hidden = rows.length > 0;
      picksStatus.textContent = t(
        pendingPicks ? 'feed.loading' : failedPicks ? 'feed.failed' : 'articles.picks.none',
      );
      status.textContent = main.failed()
        ? t('feed.failed')
        : main.empty()
          ? t('articles.followed.none')
          : '';
      // Settled empty picks would only push the articles down; then the lone list needs no heading either.
      const some = rows.length || pendingPicks || failedPicks;
      const shown = some ? [picksSection, authors, list, status] : [list, status];
      syncChildren(body, allPicks ? [picksSection] : shown);
    } else if (current === 'yours') {
      drafts.draw();
      status.textContent = main.failed()
        ? t('feed.failed')
        : main.empty() && !drafts.el.childElementCount
          ? t('articles.none')
          : '';
      syncChildren(body, [drafts.el, list, status]);
    } else {
      drawTopics();
      status.textContent = main.failed()
        ? t('feed.failed')
        : main.empty()
          ? t('articles.everyone.none')
          : '';
      syncChildren(body, [topicsBar, list, status]);
    }
  }
  input.addEventListener('input', () => {
    search = input.value;
    go.find(search);
    clearTimeout(timer);
    timer = setTimeout(() => {
      main.open(query());
      draw();
    }, 250);
    draw();
  });
  el.append(h('div', { class: 'ahome hub hub-list' }, header, input, body));
  const width = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const n = entry.contentRect.width < 440 ? 3 : entry.contentRect.width <= 820 ? 2 : 4;
    if (n !== preview) {
      preview = n;
      draw();
    }
  });
  width.observe(el);
  activate();
  defaults.follow(preference ? '' : account);
  const offAccount = env.engine.accounts.subscribe(() => {
    const next = env.engine.me();
    if (account === next) return;
    account = next;
    allPicks = false;
    picks = [];
    topics = [];
    topic = '';
    defaults.follow(preference ? '' : account);
    activate();
  });
  const offVisible = env.visible.subscribe(refreshPicks);
  const offRecorded = recorded.subscribe(draw);
  return () => {
    offAccount();
    for (const off of [offVisible, offRecorded]) off();
    width.disconnect();
    clearTimeout(timer);
    picksGeneration++;
    releasePicks?.();
    defaults.dispose();
    pickAuthors.dispose();
    main.dispose();
    picked.dispose();
  };
}
