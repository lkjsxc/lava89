import type { Draft } from '../engine/protocol.ts';
import { insertDraftEmoji, usedDraftEmoji } from '../shared/emoji-draft.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { keyCaps, pressed } from '../shared/keys.ts';
import { afterSend } from '../shared/platform.ts';
import { kv } from '../shared/storage.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { openMenu } from '../wm/menus.ts';
import { ability, abilityText, able, denied, drawOff } from './can.ts';
import { contextLine, quotedCard } from './compose-context.ts';
import { createWarning } from './compose-cw.ts';
import { type ComposeState, composeDraft, restoredDraft } from './compose-draft.ts';
import { createComposeMedia, takeFiles } from './compose-media-state.ts';
import { createMentions } from './compose-mentions.ts';
import { createChannelOutbox } from './compose-outbox.ts';
import type { Watch } from './compose-outbox-state.ts';
import { identifyDraft } from './compose-submit.ts';
import { createUploadSubmit } from './compose-upload-submit.ts';
import { createWho } from './compose-who.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { bindEmojiWarm } from './emoji-preload.ts';
import { homeDraftForEdit } from './home-drafts.ts';
import { sendWorthReporting, timingButton } from './post-timing.ts';
import { createPosted } from './posted.ts';
import type { ViewEnv } from './registry.ts';
import { sendLine } from './send-state.ts';
import { holdVisitorDraft } from './visitor-draft.ts';
export function mountCompose(
  el: HTMLElement,
  env: ViewEnv,
  channel?: string,
  reply?: { readonly id: string; readonly name: string },
): () => void {
  const { outbox: legacy, ...state } = loadViewState<ComposeState>(env.instance);
  if (reply) (state.replyTo = reply.id), (state.replyOf = undefined);
  if (state.text || state.quote || state.media?.length) identifyDraft(env.instance, state);
  const save = (): void => saveViewState(env.instance, state);
  const area = h('textarea', {
    class: 'ctext',
    rows: channel ? 2 : 4,
    placeholder: reply
      ? t('thread.replyHint', { name: reply.name })
      : t(state.replyTo ? 'compose.replyHint' : channel ? 'channel.say' : 'compose.hint'),
    'aria-label': t('view.compose'),
  });
  area.value = state.text ?? '';
  const queued = createUploadSubmit(() => {
    ready();
    area.focus({ preventScroll: true });
  });
  const edited = (): void => {
    queued.cancel();
    state.draftId = crypto.randomUUID();
    save();
    ready();
  };
  const mentions = createMentions(area, env, state, () => {
    state.text = area.value;
    edited();
  });
  const thumbs = h('div', { class: 'thumbs' });
  const result = h('div', { class: 'cresult', role: 'status' });
  let resultDraft: Draft | undefined;
  const posted = createPosted(el);
  const file = h('input', {
    type: 'file',
    multiple: true,
    accept: 'image/*,video/*,audio/*',
    hidden: true,
  });
  const attach = h(
    'button',
    {
      class: 'icon',
      title: t('compose.attach'),
      'aria-label': t('compose.attach'),
      onclick: () => able(env) && file.click(),
    },
    icon('image'),
  );
  const insert = (text: string): void => {
    const at = area.selectionStart ?? area.value.length;
    area.setRangeText(text, at, area.selectionEnd ?? at, 'end');
    area.focus({ preventScroll: true });
    area.dispatchEvent(new Event('input'));
  };
  const emoji: HTMLElement = h(
    'button',
    { class: 'icon', title: t('compose.emoji'), 'aria-label': t('compose.emoji') },
    icon('smile'),
  );
  emoji.addEventListener('click', () =>
    openEmojiPicker(env, emoji, (p) => {
      const picked = insertDraftEmoji(usedDraftEmoji(state.emoji, area.value), p);
      state.emoji = picked.emoji;
      insert(picked.text);
    }),
  );
  const post = h(
    'button',
    { class: 'btn primary', title: keyCaps('send')[0] },
    t(state.replyTo ? 'compose.reply' : 'compose.post'),
  );
  const head = h('div');
  const quoted = h('div');
  const unquote = (): void => {
    state.quote = state.quoteOf = undefined;
    edited();
    drawHead();
  };
  const drawHead = (): void => {
    const unreply = () => ((state.replyTo = state.replyOf = undefined), edited(), drawHead());
    replaceChildren(head, contextLine('compose.replyingTo', state.replyOf, unreply));
    replaceChildren(quoted, state.quote ? quotedCard(state.quoteOf, env, unquote) : null);
  };
  const warning = createWarning(state, edited, () => area.focus({ preventScroll: true }));
  const ready = (): void => {
    const can = ability(env.engine);
    post.title = abilityText(can) || (keyCaps('send')[0] ?? '');
    const shut = can !== 'ok';
    drawOff(attach, can);
    drawOff(post, can);
    post.disabled =
      !shut &&
      (!!outbox?.full() ||
        queued.waiting() ||
        media.status() === 'failed' ||
        (!area.value.trim() && !media.count() && !state.quote));
  };
  const restore = (draft: Draft): boolean => {
    const uploads = media.status();
    if (uploads === 'uploading') result.textContent = t('compose.uploadWait');
    if (uploads !== 'ready') return false;
    if (area.value || media.count()) {
      openMenu(env.layer, post, [
        {
          label: t('compose.editWhenEmpty'),
          run: () => {
            if (media.status() !== 'ready') return;
            if (!outbox.retain(composeDraft(state, area.value, media.uploaded(), channel))) {
              result.textContent = t('compose.saveFailed');
              return;
            }
            area.value = '';
            media.clear();
            if (restore(draft)) outbox.removeDraft(draft);
          },
        },
      ]);
      return false;
    }
    const next = { ...restoredDraft(state, draft), draftId: crypto.randomUUID() };
    if (!kv.persist(`view:${env.instance}`, next)) {
      result.textContent = t('compose.saveFailed');
      return false;
    }
    Object.assign(state, next);
    area.value = draft.text;
    mentions.reset();
    media.restore(draft.media ?? []);
    warning.set(state.cw);
    save();
    drawHead();
    ready();
    area.focus({ preventScroll: true });
    return true;
  };
  const update = (): void => {
    ready();
    result.hidden = resultDraft !== undefined && outbox.shownInHome(resultDraft);
  };
  const outbox = createChannelOutbox(env, legacy ?? [], update, showDelivery, restore);
  const media = createComposeMedia(thumbs, env, state, save, refresh);
  function refresh(removed = false): void {
    const postNow = queued.advance(
      removed ? 'failed' : media.status(),
      env.engine.me(),
      ability(env.engine) === 'ok' && !outbox.full(),
    );
    ready();
    if (postNow && !post.disabled) publish();
  }
  function showDelivery(...args: Parameters<Watch['delivery']>): void {
    const [draft, relays, final, error, id, ms, retrying, timing] = args;
    resultDraft = draft;
    if (error || (!relays.length && retrying === undefined)) return replaceChildren(result);
    const accepted = relays.some((r) => r.state === 'ok');
    const log = sendWorthReporting(accepted, ms, retrying) ? timingButton(env, timing) : null;
    replaceChildren(result, sendLine(relays, final, id, ms, retrying, log));
    update();
    if (!channel && !reply) posted.seen(relays, draft);
  }
  function send(byKey = false): void {
    const pressed = Date.now();
    ready();
    const can = ability(env.engine);
    if (can !== 'ok')
      return denied(env, can, can === 'signed-out' ? t('signedout.toast') : undefined);
    if (post.disabled) return;
    if (media.status() === 'uploading') {
      result.replaceChildren();
      queued.hold(env.engine.me());
      afterSend(area, byKey);
      return ready();
    }
    publish(byKey, pressed);
  }
  function publish(byKey?: boolean, pressed = Date.now()): void {
    const draftId = identifyDraft(env.instance, state);
    const draft = composeDraft(state, area.value, media.uploaded(), channel);
    const clear = (): void => {
      if (state.draftId !== draftId) return;
      const savedId = loadViewState<ComposeState>(env.instance).draftId;
      if (!channel && !reply) posted.next(draft);
      state.draftId = undefined;
      area.value = state.text = '';
      if (byKey !== undefined) afterSend(area, byKey);
      state.mentions = [];
      mentions.reset();
      state.replyTo = state.replyOf = state.quote = state.quoteOf = state.emoji = undefined;
      state.replyTo = reply?.id;
      warning.set(undefined);
      media.clear(!savedId || savedId === draftId);
      drawHead();
      ready();
    };
    queued.clear();
    resultDraft = undefined;
    result.hidden = false;
    result.replaceChildren();
    if (!outbox.publish(draft, clear, pressed, draftId))
      result.textContent = t('compose.saveFailed');
  }
  const add = (files: FileList | null | undefined): void => {
    if (files?.length && able(env)) edited(), media.add(files), ready();
  };
  area.addEventListener('input', () => ((state.text = area.value), edited()));
  area.addEventListener('keydown', (e) => {
    if (pressed(e, 'send')) e.preventDefault(), void send(true);
  });
  takeFiles(el, area, file, add);
  post.addEventListener('click', () => void send());
  const who = createWho(env, () => refresh(), reply ? 'reply' : channel ? 'message' : 'post');
  el.classList.add('compose');
  el.replaceChildren(
    head,
    warning.row,
    mentions.el,
    mentions.preview,
    thumbs,
    quoted,
    h(
      'div',
      { class: 'cbar' },
      who.el,
      h('span', { class: 'grow' }),
      warning.button,
      emoji,
      attach,
      file,
      post,
    ),
    who.why,
    result,
    queued.el,
    outbox.el,
  );
  drawHead();
  outbox.draw();
  const fromHome = homeDraftForEdit(state.fromHomeDraft, env.engine.me());
  if (fromHome && restore(fromHome.draft)) {
    state.fromHomeDraft = undefined;
    save();
    fromHome.discard();
  }
  if (!reply && (state.replyTo || state.quote)) requestAnimationFrame(() => area.focus());
  const unhold = holdVisitorDraft(env, !reply && !channel, state, area, save);
  const stopEmojiWarm = bindEmojiWarm(env, emoji);
  return () => {
    stopEmojiWarm();
    unhold();
    queued.cancel();
    if (area.value !== (state.text ?? '')) (state.text = area.value), save();
    who.dispose();
    outbox.dispose();
    mentions.dispose();
    media.dispose();
  };
}
