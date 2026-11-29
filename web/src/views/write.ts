// The Write tab (docs/articles.md): a long article in Markdown, kept on this device as it is typed, previewed by the
// engine's own parser and published as a NIP-23 article. Edit on one's own article opens one with it in.
import { clockOf } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { Disposer } from '../shared/signal.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability, able, drawOff } from './can.ts';
import { createWho } from './compose-who.ts';
import type { ViewEnv } from './registry.ts';
import { createDraftList } from './write-drafts.ts';
import { createFields, grow } from './write-fields.ts';
import { apply, bodyKeys, formatStrip, tools } from './write-format.ts';
import { createCoverField, picker, uploadPicture } from './write-media.ts';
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
  removeDraft,
} from './write-store.ts';
import { countWords, insertBlock } from './write-text.ts';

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
type WriteState = { draft?: string; mode?: Mode; edit?: EditSeed };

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

export function mountWrite(el: HTMLElement, env: ViewEnv): Disposer {
  const state = loadViewState<WriteState>(env.instance);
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
    if (isEmpty(draft) && draft.published === undefined) removeDraft(draft.id);
    else putDraft(draft), (savedAt = Date.now());
    saveViewState(env.instance, { ...state, draft: draft.id });
    foot();
  };
  const update = (patch: Partial<ArticleDraft>): void => {
    draft = { ...draft, ...patch, updatedAt: Date.now() };
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
    env.setTitle(draft.title.trim() || t('view.write'));
    preview.refresh();
    publishButton();
    foot();
    if (!isEmpty(draft)) drafts.replaceChildren();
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
    const words = countWords(`${draft.title} ${draft.body}`);
    const minutes = preview.minutes() || Math.max(1, Math.ceil(words / 300));
    replaceChildren(
      count,
      h('span', {}, t('write.words', { n: words.toLocaleString() })),
      h('span', {}, t('article.minutes', { n: minutes })),
      savedAt ? h('span', {}, t('write.saved', { time: clockOf(savedAt) })) : null,
    );
  };
  // A picture for the body: uploaded, then written in at the caret as Markdown.
  const bodyPicture = picker((file) => {
    void uploadPicture(env, file, (text) => say(text)).then((r) => {
      if (!('url' in r)) return say(t('write.uploadFailed', { reason: r.error }), 'bad');
      say('');
      const a = fields.body;
      const e = { value: a.value, start: a.selectionStart, end: a.selectionEnd };
      apply(a, insertBlock(e, `![](${r.url})`));
      grow(a);
    });
  });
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
    void publishArticle(env, env.engine.me(), sent, line, abort.signal, go).then((done) => {
      publishing = false;
      if (done && !abort.signal.aborted) {
        // The draft now records what was published; later typing makes Update available.
        const record = { publishedAt: done.publishedAt, published: contentOf(sent) };
        draft = { ...draft, ...record, as: draft.as ?? env.engine.me() };
        save();
      }
      publishButton();
    });
  };
  publish.addEventListener('click', go);
  // Modes: Write, Preview and, where the tile has room for two columns, Both.
  const modes = h('div', { class: 'seg-ctl wmodes' });
  let wide = false;
  const mode = (): Mode => {
    const m = state.mode ?? 'write';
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
            },
          },
          t(`write.mode.${m}`),
        ),
      ),
    );
    root.dataset.mode = mode();
    if (mode() !== 'write') preview.refresh(true);
  };
  const list = createDraftList(
    env,
    () => draft,
    (d) => choose(d),
  );
  const drafts = list.el;
  const drawDrafts = list.draw;
  const choose = (d: ArticleDraft): void => {
    removeDraft(draft.id);
    draft = d;
    saveViewState(env.instance, { ...state, draft: draft.id });
    fields.fill(draft);
    cover.draw();
    drafts.replaceChildren();
    env.setTitle(draft.title.trim() || t('view.write'));
    publishButton();
    preview.refresh(true);
    foot();
    fields.body.focus();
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
    fields.body,
    fields.topics,
    count,
    bodyPicture.el,
  );
  const bar = h(
    'div',
    { class: 'wbar' },
    h('div', { class: 'wbar-row' }, who.el, modes, h('span', { class: 'wgap' }), publish),
    strip,
  );
  const root: HTMLElement = h(
    'div',
    { class: 'write' },
    bar,
    line,
    who.why,
    drafts,
    h('div', { class: 'wcols' }, editor, preview.el),
  );
  el.replaceChildren(root);
  // The strip shows while the body has the keyboard; a press on it never takes the keyboard away.
  fields.body.addEventListener('focus', () => root.classList.add('typing'));
  fields.body.addEventListener('blur', () => root.classList.remove('typing'));
  const sizes = new ResizeObserver(([entry]) => {
    const next = (entry?.contentRect.width ?? 0) >= 900;
    if (next !== wide) (wide = next), drawModes();
  });
  sizes.observe(el);
  env.setTitle(draft.title.trim() || t('view.write'));
  drawModes();
  drawDrafts();
  publishButton();
  foot();
  requestAnimationFrame(() => fields.growAll());
  const offVisible = env.visible.subscribe((on) => void (on && fields.growAll()));
  return () => {
    save();
    abort.abort();
    sizes.disconnect();
    offVisible();
    who.dispose();
    preview.dispose();
  };
}
