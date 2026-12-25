// Write, a place inside the Articles tab (docs/articles.md): a long article in Markdown, kept on this device as it is
// typed, previewed by the engine's own parser and published as a NIP-23 article. Edit on one's own article opens
// Articles at this place with the article in it; the bar's first button returns to the Articles home.
import { clockOf } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { Disposer } from '../shared/signal.ts';
import { saveViewState } from '../shared/view-state.ts';
import { articleCount } from './article-face.ts';
import { ability, able, drawOff } from './can.ts';
import { createWho } from './compose-who.ts';
import type { ViewEnv } from './registry.ts';
import { createBodyMedia } from './write-body-media.ts';
import { createFields } from './write-fields.ts';
import { createFollow } from './write-follow.ts';
import { bodyKeys, formatStrip, tools } from './write-format.ts';
import { createCoverField } from './write-media.ts';
import { createPreview } from './write-preview.ts';
import { changed as differs, missing, publishArticle } from './write-publish.ts';
import {
  type ArticleDraft,
  contentOf,
  getDraft,
  isEmpty,
  listDrafts,
  newDraft,
  putDraft,
  recorded,
  recordPublished,
  removeDraft,
  withPublished,
} from './write-store.ts';

type Mode = 'write' | 'preview' | 'both';
/** What Edit hands over: the article as published, for a draft that keeps its address and first date. */
export type EditSeed = {
  readonly as: string;
  readonly identifier: string;
  readonly title: string;
  readonly summary?: string;
  readonly image?: string;
  readonly topics: readonly string[];
  readonly publishedAt?: number;
  readonly source: string;
};
export type WriteState = {
  draft?: string;
  mode?: Mode;
  edit?: EditSeed;
  place?: 'home' | 'write';
  section?: 'followed' | 'everyone' | 'yours';
  search?: string;
};

function startingDraft(state: WriteState, me: string): ArticleDraft {
  const kept = state.draft ? getDraft(state.draft) : undefined;
  if (kept) return kept;
  const e = state.edit;
  if (!e) return newDraft(me || undefined);
  // Editing the same article again continues its kept draft rather than starting over.
  const same = listDrafts().find((d) => d.identifier === e.identifier && d.as === e.as);
  if (same) return same;
  const seeded = newDraft(e.as, {
    identifier: e.identifier,
    title: e.title,
    summary: e.summary ?? '',
    image: e.image ?? '',
    topics: e.topics.join(' '),
    body: e.source,
    publishedAt: e.publishedAt,
  });
  return { ...seeded, published: contentOf(seeded) };
}

/** `state` is the tab's own (shared with the Articles home, which owns `place`); `back` returns to the home. */
export function mountWrite(
  el: HTMLElement,
  env: ViewEnv,
  state: WriteState,
  back: () => void,
): Disposer {
  let draft = startingDraft(state, env.engine.me());
  const abort = new AbortController();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let savedAt = 0;
  let publishing = false;
  const line = h('div', { class: 'wline', role: 'status' });
  const say = (text: string, tone = ''): void => {
    line.dataset.tone = tone;
    replaceChildren(line, text ? h('span', {}, text) : null);
  };
  const save = (): void => {
    clearTimeout(saveTimer);
    draft = withPublished(draft);
    if (isEmpty(draft) && draft.published === undefined) removeDraft(draft.id);
    else putDraft(draft), (savedAt = Date.now());
    saveViewState(env.instance, { ...state, draft: draft.id });
    foot();
  };
  const update = (patch: Partial<ArticleDraft>): void => {
    draft = { ...draft, ...patch, updatedAt: Date.now() };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
    env.setTitle(draft.title.trim() || t('write.tab'));
    preview.refresh();
    publishButton();
  };
  const fields = createFields(() => draft, update);
  const preview = createPreview(env, () => draft);
  const cover = createCoverField(
    env,
    () => draft.image,
    (image) => update({ image }),
    say,
  );
  const count = h('div', { class: 'wcount' });
  const foot = (): void => {
    replaceChildren(
      count,
      h('span', {}, articleCount(preview.chars())),
      savedAt ? h('span', {}, t('write.saved', { time: clockOf(savedAt) })) : null,
    );
  };
  // A picture for the body: uploaded, then written in at the caret as Markdown.
  const bodyPicture = createBodyMedia(
    env,
    fields.body,
    fields.source.point,
    () => draft.id,
    say,
    abort.signal,
  );
  bodyKeys(fields.body);
  const strip = formatStrip(
    fields.body,
    tools(() => able(env) && bodyPicture.open()),
  );
  const publish = h('button', { class: 'btn', type: 'button' });
  const publishButton = (): void => {
    publish.textContent = t(draft.published === undefined ? 'write.publish' : 'write.update');
    const ready = !missing(draft) && differs(draft) && !publishing;
    publish.className = ready && ability(env.engine) === 'ok' ? 'btn primary' : 'btn';
    // As the composer's Post: drawn off while the reader cannot write, its press says why (owner, 2026-11-29).
    drawOff(publish, ability(env.engine));
  };
  const who = createWho(env, () => publishButton());
  const go = (): void => {
    if (publishing || !able(env)) return;
    const lack = missing(draft);
    if (lack) {
      say(t(lack === 'title' ? 'write.needTitle' : 'write.needBody'), 'bad');
      (lack === 'title' ? fields.title : fields.body).focus();
      return;
    }
    if (!differs(draft)) return;
    publishing = true;
    publishButton();
    save();
    const sent = draft;
    const as = env.engine.me();
    void publishArticle(env, as, sent, line, abort.signal, go).then((done) => {
      publishing = false;
      // The draft now records what was published; later typing makes Update available.
      if (done) {
        const record = { as, publishedAt: done.publishedAt, published: contentOf(sent) };
        draft = { ...draft, ...record, as: draft.as ?? as };
        recordPublished(sent.id, record);
      }
      if (!abort.signal.aborted) publishButton();
    });
  };
  publish.addEventListener('click', go);
  // Modes: Write, Preview and, where the tile has room for two columns, Both.
  const modes = h('div', { class: 'seg-ctl wmodes' });
  let wide = false;
  const mode = (): Mode => {
    const m = state.mode ?? (wide ? 'both' : 'write');
    return m === 'both' && !wide ? 'write' : m;
  };
  const drawModes = (): void => {
    const list: Mode[] = wide ? ['write', 'preview', 'both'] : ['write', 'preview'];
    replaceChildren(
      modes,
      list.map((m) =>
        h(
          'button',
          {
            class: m === mode() ? 'chip on' : 'chip',
            type: 'button',
            'aria-pressed': m === mode(),
            onclick: () => {
              state.mode = m;
              saveViewState(env.instance, { ...state, draft: draft.id });
              drawModes();
              if (mode() !== 'preview') fields.growAll();
            },
          },
          t(`write.mode.${m}`),
        ),
      ),
    );
    root.dataset.mode = mode();
    if (mode() !== 'write') preview.refresh(true);
    if (mode() === 'both') follow.drawn();
  };
  const editor = h(
    'div',
    { class: 'wedit' },
    draft.published !== undefined && state.edit
      ? h('div', { class: 'wnote' }, t('write.editing'))
      : null,
    cover.el,
    fields.title,
    fields.summary,
    fields.source.el,
    fields.topics,
    count,
    bodyPicture.el,
  );
  const bar = h(
    'div',
    { class: 'wbar' },
    h(
      'div',
      { class: 'wbar-row' },
      h(
        'button',
        { class: 'wback', type: 'button', onclick: back },
        h('span', { 'aria-hidden': 'true' }, '‹'),
        t('view.articles'),
      ),
      who.el,
      modes,
      h('span', { class: 'wgap' }),
      publish,
    ),
    strip,
  );
  const root: HTMLElement = h(
    'div',
    { class: 'write' },
    bar,
    line,
    who.why,
    h('div', { class: 'wcols' }, editor, preview.el),
  );
  el.replaceChildren(root);
  const follow = createFollow(
    fields.source,
    fields.body,
    el,
    bar,
    preview.el,
    () => mode() === 'both',
    abort.signal,
  );
  preview.onDraw(() => {
    follow.drawn();
    foot();
  });
  // The strip shows while the body has the keyboard; a press on it never takes the keyboard away.
  fields.body.addEventListener('focus', () => root.classList.add('typing'));
  fields.body.addEventListener('blur', () => root.classList.remove('typing'));
  const sizes = new ResizeObserver(([entry]) => {
    const next = (entry?.contentRect.width ?? 0) >= 900;
    root.style.setProperty('--wtile-h', `${el.clientHeight}px`);
    root.style.setProperty('--wbar-h', `${bar.offsetHeight}px`);
    if (next !== wide) {
      wide = next;
      drawModes();
    }
    if (mode() !== 'preview') fields.growAll();
  });
  sizes.observe(el);
  const barSize = new ResizeObserver(() =>
    root.style.setProperty('--wbar-h', `${bar.offsetHeight}px`),
  );
  barSize.observe(bar);
  env.setTitle(draft.title.trim() || t('write.tab'));
  drawModes();
  preview.refresh();
  publishButton();
  foot();
  requestAnimationFrame(() => fields.growAll());
  const offRecorded = recorded.subscribe(() => ((draft = withPublished(draft)), publishButton()));
  const offVisible = env.visible.subscribe(
    (on) => void (on && mode() !== 'preview' && fields.growAll()),
  );
  return () => {
    save();
    abort.abort();
    sizes.disconnect();
    barSize.disconnect();
    offRecorded();
    offVisible();
    who.dispose();
    preview.dispose();
  };
}
