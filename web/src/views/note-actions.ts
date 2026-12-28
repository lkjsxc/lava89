import { hasActionWindows } from '../engine/action-window-types.ts';
import type { ActResult } from '../engine/client.ts';
import type { Action, NoteRow } from '../engine/protocol.ts';
import { countText } from '../shared/format.ts';
import { h, setAttrs, syncChildren } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import type { IconName } from '../shared/icons.ts';
import { groupReactions } from '../shared/reactions.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { ability, abilityText, able, failureText } from './can.ts';
import type { Quoted } from './compose-context.ts';
import {
  type CountAction,
  countActionInFlight,
  countActionPending,
  countPublication,
} from './count-actions.ts';
import { publishCountAction } from './count-publication.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { actionWhat } from './failure-words.ts';
import { actionButton, updateChips } from './note-controls.ts';
import { noteMenu } from './note-menu.ts';
import { canReplyTo } from './note-reply.ts';
import { fullText } from './note-text.ts';
import { plainName, toast } from './parts.ts';
import { dressQuick, HEART, quickMine, quickOf } from './quick-reaction.ts';
import { drawQuickReaction } from './quick-reaction-owner.ts';
import { createReactors } from './reactors.ts';
import type { ViewEnv } from './registry.ts';
import { repostLineOf } from './reposters.ts';
import { withZapReactions, zapActions } from './zap-acts.ts';
import { openZapTab } from './zap-route.ts';

const failed = (env: ViewEnv, r: ActResult, action: Action): void => {
  if (!r.ok && !r.windowManaged) toast(env.layer, failureText(r.error, actionWhat(action)));
};
/** Sends an action as the active account; says so when it could not be done. */
export async function act(env: ViewEnv, make: (as: string) => Action): Promise<boolean> {
  if (!able(env)) return false;
  const as = env.engine.me();
  const action = make(as);
  const r = await env.engine.act(action);
  failed(env, r, action);
  return r.ok;
}
function publishCounted(env: ViewEnv, id: string, what: CountAction, removing = false): void {
  if (!able(env)) return;
  const as = env.engine.me();
  const action: Action = { a: 'publish', as, what: countPublication(id, what, removing) };
  publishCountAction(env, id, what, action, (r) => failed(env, r, action), removing);
}
const readOnlyAct = (row: NoteRow): boolean =>
  row.eventKind !== undefined && [6, 7, 16, 9735].includes(row.eventKind);

/** Reactions under a note can be switched off in Settings; the note a thread was opened on keeps them. */
const showsReactions = (row: NoteRow, env: ViewEnv): boolean =>
  row.thread?.role === 'focus' || env.settings.get().noteReactions;

const reactorEnds = new WeakMap<HTMLElement, ReturnType<typeof createReactors>>();
export function reactionChips(
  given: NoteRow,
  env: ViewEnv,
  previous?: HTMLElement,
): HTMLElement | null {
  if (!showsReactions(given, env)) return null;
  const row = withZapReactions(given, env);
  // Reposts alone still draw the row, whose disclosure opens the reposters, unless the "reposted by" line above the note
  // already does (owner Post 353056).
  const reposted =
    row.counts.reposts > 0 && !repostLineOf(row) && env.engine.activity !== undefined;
  if (readOnlyAct(row) || (!row.reactions.length && !reposted)) return null;
  const chips = previous ?? h('div', { class: 'chips' });
  if (!reactorEnds.has(chips)) reactorEnds.set(chips, createReactors(row, env));
  reactorEnds.get(chips)?.sync(row);
  return updateChips(
    groupReactions(row.reactions),
    row.counts.partial,
    (r) => publishCounted(env, row.id, { ...r, k: 'reaction' }, r.mine),
    chips,
    reactorEnds.get(chips),
    (r) =>
      countActionPending(env.engine.accounts.get().active ?? '', row.id, { ...r, k: 'reaction' }),
  );
}

/** `chips`: whether reaction chips are drawn under the row; without them (a compact note above a thread's focus) the
 * heart carries the total. `reference`: the note is a quiet reference (a reaction's target, a replied-to note, a
 * repost's original; owner Post 258113): Reply, Repost and ⋯ only, without counts, acting on this note's own id. */
export function actionRow(
  row: NoteRow,
  env: ViewEnv,
  chips = true,
  actions: HTMLElement = h('div', { class: 'acts' }),
  reference = false,
): HTMLElement | null {
  // A reaction or repost drawn as a row has no actions of its own; its time opens its moment. A zap has its act's.
  if (readOnlyAct(row)) return zapActions(row, env, actions, reference);
  const lang = getLang();
  const n = (v: number): string => (v && !reference ? countText(v, row.counts.partial, lang) : '');
  // Signed out or read-only: what would publish is drawn off and says why; the counts stay readable.
  const can = ability(env.engine);
  const off = can !== 'ok';
  // A visitor is not shown the actions without a count. An account that cannot sign now keeps each in place, off.
  const bare = can === 'signed-out';
  const button = (
    name: IconName,
    label: Key,
    count: string,
    on: boolean,
    run: (el: HTMLElement, event: MouseEvent) => void,
    writes = true,
  ): HTMLButtonElement => {
    const dead = off && writes;
    const text = t(label);
    const el = actionButton(
      actions,
      name,
      text,
      dead ? `${text}: ${abilityText(can)}` : text,
      count,
      on,
      dead,
    );
    // A key can press a button the row is not showing: what it opens then stands at the "…".
    el.onclick = (e) => (
      e.stopPropagation(), dead ? void able(env) : run(folded(el) ? more : el, e)
    );
    return el;
  };
  // Pressing the reader's own quick reaction again takes it back.
  const reactions = groupReactions(row.reactions);
  const quoteOf: Quoted = {
    author: row.author,
    at: row.at,
    text: fullText(row).slice(0, 400),
    media: row.media.length,
    ...(row.cw === undefined ? {} : { cw: row.cw }),
  };
  // A narrow tile folds the bookmark (unless it is set) and then the zap into the "…" menu: the row hides them by
  // the tile's width, and the menu offers whatever the row is not showing.
  const folded = (el: HTMLElement): boolean => getComputedStyle(el).display === 'none';
  const zapRun = (el: HTMLElement, event?: MouseEvent): void =>
    openZapTab(env, el, { k: 'event', id: row.id }, row.author, event);
  const markLabel: Key = row.mine.bookmarked ? 'act.unbookmark' : 'act.bookmark';
  const marked = (on: boolean): Promise<boolean> =>
    act(env, (as) => ({ a: 'bookmark', as, id: row.id, on }));
  const markRun = async (): Promise<void> => {
    const was = row.mine.bookmarked;
    if ((await marked(!was)) && was && !hasActionWindows(env.engine))
      toast(env.layer, t('undo.unbookmarked'), () => void marked(true));
  };
  const zap = button(
    'zap',
    'act.zap',
    row.counts.zaps
      ? countText(
          row.counts.zaps,
          row.counts.partial ||
            !!row.counts.zapLimited ||
            (row.counts.zapState !== undefined && row.counts.zapState !== 'ready'),
          lang,
        )
      : '',
    !!row.mine.zapped,
    zapRun,
    false,
  );
  zap.onauxclick = (event) => {
    if (event.button !== 1) return;
    event.stopPropagation();
    zapRun(zap, event);
  };
  const mark = button('bookmark', markLabel, '', row.mine.bookmarked, () => void markRun());
  const repostItems = (): MenuItem[] => [
    {
      label: t(row.mine.reposted ? 'act.unrepost' : 'act.repost'),
      disabled: countActionInFlight(env.engine.accounts.get().active ?? '', row.id, {
        k: 'repost',
      }),
      run: () => publishCounted(env, row.id, { k: 'repost' }, row.mine.reposted),
    },
    { label: t('act.quote'), run: () => env.open('compose', { quote: row.id, quoteOf }) },
  ];
  const repost = button(
    'repost',
    'act.repost',
    n(row.counts.reposts),
    row.mine.reposted,
    (el, e) => {
      if (e.detail <= 1) openMenu(env.layer, el, repostItems());
    },
  );
  setAttrs(repost, {
    'aria-busy': countActionPending(env.engine.accounts.get().active ?? '', row.id, { k: 'repost' })
      ? true
      : null,
  });
  const heart = button(
    'heart',
    'act.react',
    chips && showsReactions(row, env) && row.reactions.length ? '' : n(row.counts.reactions),
    false,
    (_, e) => {
      if (e.detail > 1) return;
      const quick = quickOf(env);
      const mine = quickMine(reactions, quick);
      publishCounted(env, row.id, { ...(mine ?? quick), k: 'reaction' }, !!mine);
    },
  );
  drawQuickReaction(heart, env.settings, (chosen) => {
    const quick = chosen ?? HEART;
    const on = !!quickMine(reactions, quick);
    const as = env.engine.accounts.get().active ?? '';
    dressQuick(heart, env, quick, !off);
    heart.classList.toggle('on', on);
    setAttrs(heart, {
      'aria-pressed': on,
      'aria-busy': countActionPending(as, row.id, { ...quick, k: 'reaction' }) || null,
    });
  });
  // Wherever Reply is pressed, the reply is written in the note's thread, in the field under it (a channel message's
  // reply stays in its channel); a thread answers its own focus itself.
  const reply = !canReplyTo(row)
    ? (actions.querySelector<HTMLElement>('span.a-reply') ??
      h('span', { class: 'act a-reply', 'aria-hidden': 'true' }))
    : button('reply', 'act.reply', n(row.counts.replies), false, () =>
        env.reply?.(row)
          ? undefined
          : env.open('thread', { id: row.id, title: plainName(row.author), reply: true }),
      );
  const more = button(
    'more',
    'act.more',
    '',
    false,
    (el) =>
      openMenu(env.layer, el, noteMenu(row, env, el, foldedItems(el), act), { followRow: true }),
    false,
  );
  const smile = bare
    ? null
    : button('smile', 'emoji.pick', '', false, (el) =>
        openEmojiPicker(env, el, (p) => publishCounted(env, row.id, { ...p, k: 'reaction' })),
      );
  syncChildren(
    actions,
    reference
      ? [reply, repost, more]
      : [reply, repost, heart, zap, smile, bare ? null : mark, more],
  );
  return actions;

  /** The buttons this row is not showing, as menu items: folded by the tile's width, or by the setting. */
  function foldedItems(anchor: HTMLElement): MenuItem[] {
    const press = (el: HTMLElement, label = el.getAttribute('aria-label') ?? ''): MenuItem => ({
      label,
      count: el.lastElementChild?.textContent ?? '',
      off,
      run: () => el.click(),
    });
    const [first, quote] = repostItems();
    const reposts = press(repost).count;
    // A reference's row draws neither the bookmark nor the zap, so its menu always offers them.
    return [
      ...(folded(reply) && reply.matches('button') ? [press(reply)] : []),
      ...(folded(repost)
        ? off || !first || !quote
          ? [press(repost)]
          : [{ ...first, count: reposts }, quote]
        : []),
      ...(!reference && folded(heart)
        ? [press(heart, heart.classList.contains('on') ? t('act.unreact') : undefined)]
        : []),
      ...(smile && !reference && folded(smile) ? [press(smile)] : []),
      ...(!bare && (reference || folded(mark))
        ? [{ label: t(markLabel), off, run: () => void markRun() }]
        : []),
      ...(reference || folded(zap)
        ? [{ ...press(zap), off: false, run: () => zapRun(anchor) }]
        : []),
    ];
  }
}
