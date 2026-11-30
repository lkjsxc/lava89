import type { Subscription } from '../engine/client.ts';
import type { CustomFeed } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import type { MenuItem } from '../wm/menus.ts';
import { ability } from './can.ts';
import { openCustomCatalog, publishCustomTab } from './custom-feed-catalog.ts';
import { createCustomEditor } from './custom-feed-editor.ts';
import { defaultForm, fromForm, type Has } from './custom-feed-form.ts';
import { customNotices, REFUSALS } from './custom-feed-notices.ts';
import {
  type CustomTab,
  type CustomTabState,
  customTabs,
  dropCustomTab,
  restoreCustomTab,
  saveCustomTab,
} from './custom-feed-store.ts';
import { mountFeed } from './feed.ts';
import type { FeedState } from './feed-state.ts';
import { copy, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function mountCustomFeed(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<CustomTabState & FeedState>(env.instance);
  const top = h('div', { class: 'custom-top' });
  const panel = h('div');
  const notices = h('div', { class: 'custom-notices faint', role: 'status' });
  top.append(panel, notices);
  let refresh = (): void => undefined;
  let editor: ReturnType<typeof createCustomEditor> | undefined;
  let lookup: Subscription | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let publishing = false;
  const lifetime = new AbortController();
  let pending = !state.customFeed && !!state.ref;
  let missing = false;
  let displayedFeed = state.customFeed ?? (pending ? ['union'] : fromForm(defaultForm()));
  let displayedHas = state.has;
  let codes: readonly string[] = [];
  let beforeEdit = state.editing ? customTabs().find(({ id }) => id === state.id) : undefined;
  if (!state.customFeed && !state.ref) {
    state.editing = true;
    state.customFeed = displayedFeed;
  }
  const saveView = (): void => saveViewState(env.instance, state);
  const setName = (name?: string): void =>
    env.setTitle(name?.trim() || t(state.editing ? 'custom.make' : 'view.custom'));
  const showError = (): void => {
    toast(env.layer, t('custom.saveFailed'));
  };
  const model = (): CustomTab | undefined => {
    const title = state.title?.trim();
    if (!title || !state.customFeed) return;
    return {
      id: state.id ?? crypto.randomUUID(),
      title,
      customFeed: state.customFeed,
      address: state.address,
      has: state.has,
      identifier: state.identifier,
      publishedBy: state.publishedBy,
    };
  };
  const finish = (tab: CustomTab): boolean => {
    if (!saveCustomTab(tab)) {
      showError();
      return false;
    }
    Object.assign(state, tab, { imported: false, editing: false });
    beforeEdit = undefined;
    saveView();
    draw();
    return true;
  };
  const save = (): void => {
    if (editor && (!editor.valid() || codes.some((code) => REFUSALS[code]))) return;
    const tab = model();
    if (tab) finish(tab);
  };
  const publish = async (): Promise<void> => {
    if (
      publishing ||
      (editor && !editor.valid()) ||
      codes.some((code) => REFUSALS[code]) ||
      ability(env.engine) !== 'ok'
    )
      return;
    const tab = model();
    if (!tab || !finish(tab)) return;
    publishing = true;
    draw();
    const result = await publishCustomTab(env.engine, tab, lifetime.signal);
    if (lifetime.signal.aborted) return;
    publishing = false;
    if (result && state.id === result.id && finish(result)) toast(env.layer, t('custom.published'));
    else if (!result) toast(env.layer, t('custom.publishFailed'));
    draw();
  };
  const preview = (feed: CustomFeed, has?: Has): void => {
    state.customFeed = feed;
    state.has = has;
    codes = [];
    notices.textContent = '';
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      if (JSON.stringify(displayedFeed) !== JSON.stringify(feed) || displayedHas !== has) {
        displayedFeed = feed;
        displayedHas = has;
        refresh();
      }
      saveView();
    }, 225);
  };
  const edit = (): void => {
    beforeEdit = state.id ? model() : undefined;
    state.editing = true;
    saveView();
    draw();
  };
  const cancel = (): void => {
    if (!beforeEdit) return env.close();
    Object.assign(state, beforeEdit, { editing: false });
    preview(beforeEdit.customFeed, beforeEdit.has);
    draw();
  };
  const remove = (): void => {
    const tab = model();
    if (!tab) return;
    const saved = customTabs().find(({ id }) => id === tab.id);
    const target = saved ?? tab;
    if (!dropCustomTab(target)) return showError();
    env.close();
    toast(env.layer, t('custom.deleted', { name: target.title }), () => {
      if (!restoreCustomTab(target, !!saved)) showError();
    });
  };
  const draw = (): void => {
    setName(state.title);
    editor?.dispose();
    editor = undefined;
    if (state.editing && state.customFeed) {
      const saved = h(
        'button',
        { type: 'button', class: 'btn primary', onclick: save },
        t('custom.save'),
      );
      const send = h(
        'button',
        { type: 'button', class: 'btn', onclick: () => void publish() },
        t('write.publish'),
      );
      const back = h(
        'button',
        { type: 'button', class: 'btn', onclick: cancel },
        t('custom.cancel'),
      );
      send.hidden = ability(env.engine) !== 'ok';
      editor = createCustomEditor({
        env,
        title: state.title ?? '',
        feed: state.customFeed,
        has: state.has,
        editing: !!state.id,
        actions: [saved, send, back],
        titleChanged(title) {
          state.title = title;
          setName(title);
          saveView();
        },
        preview,
      });
      panel.replaceChildren(editor.el);
    } else if (pending || missing || publishing) {
      panel.replaceChildren(
        h(
          'div',
          { class: 'custom-notices muted', role: 'status' },
          t(missing ? 'custom.missing' : pending ? 'feed.loading' : 'custom.signing'),
        ),
      );
    } else if (state.imported) {
      panel.replaceChildren(
        h(
          'div',
          { class: 'custom-actions custom-import' },
          h('button', { class: 'btn', onclick: save }, t('custom.saveYours')),
        ),
      );
    } else panel.replaceChildren();
  };
  env.menu((): readonly MenuItem[] => {
    const tab = model();
    if (!tab || pending || missing || publishing) return [];
    return [
      ...(!state.editing ? [{ label: t('custom.edit'), run: edit }] : []),
      {
        label: t('custom.duplicate'),
        run: () =>
          env.open('custom', {
            title: tab.title,
            customFeed: tab.customFeed,
            has: tab.has,
            editing: true,
          }),
      },
      ...(!state.editing && ability(env.engine) === 'ok'
        ? [{ label: t('write.publish'), run: () => void publish() }]
        : []),
      ...(state.address
        ? [{ label: t('menu.copyLink'), run: () => void copy(env, state.address!) }]
        : []),
      ...((!state.imported && state.publishedBy) || customTabs().some(({ id }) => id === tab.id)
        ? [{ label: t('custom.delete'), danger: true, run: remove }]
        : []),
    ];
  });
  const offAccount = env.engine.accounts.subscribe(() => {
    const button = panel.querySelector<HTMLButtonElement>('.custom-actions > button:nth-child(2)');
    if (state.editing && button) button.hidden = ability(env.engine) !== 'ok';
  });
  draw();
  const feed = mountFeed(el, env, 'custom', {
    state,
    head: top,
    local: () => ({ customFeed: displayedFeed, ...(displayedHas ? { has: [displayedHas] } : {}) }),
    refresh: (reopen) => {
      refresh = reopen;
    },
    status(status) {
      codes = status.customFeedNotices ?? codes;
      notices.textContent = customNotices(codes);
    },
  });
  const openLink = (): void => {
    if (!pending || !state.ref || !env.visible.get() || lookup) return;
    const ref = state.ref;
    let read = false;
    let settled = false;
    const onMissing = (): void => {
      if (!pending || !read || !settled) return;
      missing = true;
      draw();
    };
    lookup = openCustomCatalog(
      env.engine,
      { ref, account: env.engine.me() || undefined },
      ([tab]) => {
        read = true;
        if (!tab) return onMissing();
        if (!pending) return;
        pending = false;
        missing = false;
        Object.assign(state, tab, { imported: !customTabs().some((saved) => saved.id === tab.id) });
        preview(tab.customFeed, tab.has);
        draw();
        queueMicrotask(() => {
          lookup?.close();
          lookup = undefined;
        });
      },
      (status) => {
        settled = status.phase === 'done' || status.phase === 'failed';
        onMissing();
      },
    );
  };
  const offVisible = env.visible.subscribe((visible) => {
    if (visible) openLink();
    else {
      lookup?.close();
      lookup = undefined;
    }
  });
  openLink();
  return () => {
    offVisible();
    offAccount();
    lookup?.close();
    editor?.dispose();
    lifetime.abort();
    clearTimeout(debounce);
    saveView();
    feed();
  };
}
