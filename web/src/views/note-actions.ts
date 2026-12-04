// What can be done with a note: the icon row (reply, repost or quote, like, zap, then any emoji, bookmark, more) and
// under it the reaction chips, so the row never moves when the first reaction arrives. Every action shows at once (the engine patches the row) and reports a failure in words.
import type { ActResult } from '../engine/client.ts';
import type { Action, MuteTarget, NoteRow } from '../engine/protocol.ts';
import { countText } from '../shared/format.ts';
import { h, setAttrs, syncChildren } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import type { IconName } from '../shared/icons.ts';
import { LAVA89_ORIGIN } from '../shared/nostr-link.ts';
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
import { mediaDeleteItem } from './media-delete.ts';
import { actionButton, updateChips } from './note-controls.ts';
import { pinItems } from './note-pins.ts';
import { fullText } from './note-text.ts';
import { copy, plainName, toast } from './parts.ts';
import { dressQuick, quickMine, quickOf } from './quick-reaction.ts';
import { createReactors } from './reactors.ts';
import type { ViewEnv } from './registry.ts';
import { repostersOf } from './reposters.ts';
import { momentMenuButton, momentMenuItem, noteMoment } from './their-home.ts';
import { openZapTab } from './zap-route.ts';

const failed = (env: ViewEnv, r: ActResult): void => {
  if (!r.ok) toast(env.layer, failureText(r.error));
};
/** Sends an action as the active account; says so when it could not be done. */
export async function act(env: ViewEnv, make: (as: string) => Action): Promise<boolean> {
  if (!able(env)) return false;
  const as = env.engine.me();
  const r = await env.engine.act(make(as));
  failed(env, r);
  return r.ok;
}
function publishCounted(env: ViewEnv, id: string, what: CountAction, removing = false): void {
  if (!able(env)) return;
  const as = env.engine.me();
  publishCountAction(
    env,
    id,
    what,
    { a: 'publish', as, what: countPublication(id, what, removing) },
    (r) => failed(env, r),
    removing,
  );
}
// Act faces and their exact publication targets remain held until S6.
const readOnlyAct = (row: NoteRow): boolean =>
  row.eventKind !== undefined && [6, 7, 16, 9735].includes(row.eventKind);

const reactorEnds = new WeakMap<HTMLElement, ReturnType<typeof createReactors>>();
export function reactionChips(
  row: NoteRow,
  env: ViewEnv,
  previous?: HTMLElement,
): HTMLElement | null {
  if (readOnlyAct(row) || !row.reactions.length) return null;
  const chips = previous ?? h('div', { class: 'chips' });
  if (!reactorEnds.has(chips)) reactorEnds.set(chips, createReactors(row, env));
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
 * heart carries the total. */
export function actionRow(
  row: NoteRow,
  env: ViewEnv,
  chips = true,
  actions: HTMLElement = h('div', { class: 'acts' }),
): HTMLElement | null {
  if (readOnlyAct(row)) {
    const previous = actions.querySelector<HTMLButtonElement>(':scope > .actx-more');
    const more = momentMenuButton(noteMoment(row), env, previous);
    if (!more) return null;
    more.dataset.act = row.id;
    syncChildren(actions, [more]);
    return actions;
  }
  const lang = getLang();
  const n = (v: number): string => (v ? countText(v, row.counts.partial, lang) : '');
  // Signed out or read-only: what would publish is drawn off and says why; the counts stay readable.
  const can = ability(env.engine);
  const off = can !== 'ok';
  // A visitor never had the actions without a count, so they are not drawn. An account that cannot sign right
  // now (a public key, a locked key) keeps every action in its place, drawn off, and a press says why.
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
    el.onclick = (e) => (e.stopPropagation(), dead ? void able(env) : run(el, e));
    return el;
  };
  // Pressing the reader's own quick reaction again takes it back.
  const quick = quickOf(env);
  const mine = quickMine(groupReactions(row.reactions), quick);
  const quoteOf: Quoted = {
    author: row.author,
    at: row.at,
    text: fullText(row).slice(0, 400),
    media: row.media.length,
    ...(row.cw === undefined ? {} : { cw: row.cw }),
  };
  const publish = (what: Extract<Action, { a: 'publish' }>['what']) => () =>
    void act(env, (as) => ({ a: 'publish', as, what }));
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
    if ((await marked(!was)) && was)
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
  const counted = repostersOf(actions, row, env)?.count(actions, n(row.counts.reposts)) ?? null;
  const mark = button('bookmark', markLabel, '', row.mine.bookmarked, () => void markRun());
  const repost = button(
    'repost',
    'act.repost',
    counted ? '' : n(row.counts.reposts),
    row.mine.reposted,
    (el, e) => {
      if (e.detail > 1) return;
      openMenu(env.layer, el, [
        {
          label: t(row.mine.reposted ? 'act.unrepost' : 'act.repost'),
          disabled: countActionInFlight(env.engine.accounts.get().active ?? '', row.id, {
            k: 'repost',
          }),
          run: () => publishCounted(env, row.id, { k: 'repost' }, row.mine.reposted),
        },
        { label: t('act.quote'), run: () => env.open('compose', { quote: row.id, quoteOf }) },
      ]);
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
    chips && row.reactions.length ? '' : n(row.counts.reactions),
    Boolean(mine),
    (_, e) => {
      if (e.detail > 1) return;
      publishCounted(env, row.id, { ...(mine ?? quick), k: 'reaction' }, !!mine);
    },
  );
  setAttrs(heart, {
    'aria-busy': countActionPending(env.engine.accounts.get().active ?? '', row.id, {
      ...quick,
      k: 'reaction',
    })
      ? true
      : null,
  });
  syncChildren(actions, [
    // Wherever Reply is pressed, the reply is written in the note's thread, in the field under it (a channel
    // message's reply stays in its channel); a thread answers its own focus itself.
    row.eventKind !== undefined && row.eventKind !== 30023 && !row.napplet
      ? (actions.querySelector('span.a-reply') ??
        h('span', { class: 'act a-reply', 'aria-hidden': 'true' }))
      : button('reply', 'act.reply', n(row.counts.replies), false, () =>
          env.reply?.(row)
            ? undefined
            : env.open('thread', { id: row.id, title: plainName(row.author), reply: true }),
        ),
    repost,
    counted,
    dressQuick(heart, env, quick, !off),
    zap,
    bare
      ? null
      : button('smile', 'emoji.pick', '', false, (el) =>
          openEmojiPicker(env, el, (p) => publishCounted(env, row.id, { ...p, k: 'reaction' })),
        ),
    bare ? null : mark,
    button(
      'more',
      'act.more',
      '',
      false,
      (el) => openMenu(env.layer, el, moreItems(el), { followRow: true }),
      false,
    ),
  ]);
  return actions;

  function moreItems(anchor: HTMLElement): MenuItem[] {
    const mute = (label: string, target: MuteTarget): MenuItem => ({
      label,
      off,
      run: () => void act(env, (as) => ({ a: 'mute', as, target, on: true })),
    });
    const moment = momentMenuItem(noteMoment(row), env);
    const showMark = !bare && folded(mark);
    const showZap = folded(zap);
    return [
      ...(showMark ? [{ label: t(markLabel), off, run: () => void markRun() }] : []),
      ...(showZap ? [{ label: t('act.zap'), run: () => zapRun(anchor) }] : []),
      ...(moment ? [{ ...moment, sep: showMark || showZap }] : []),
      { label: t('menu.copyText'), run: () => void copy(env, fullText(row)), sep: Boolean(moment) },
      {
        label: t('menu.copyLink'),
        run: () => void copy(env, `${location.origin}${row.copyLink ?? `/n/${row.bech32}`}`),
      },
      ...(row.shareEvent
        ? [
            {
              label: t('menu.copyLava89Link'),
              run: () => void copy(env, `${LAVA89_ORIGIN}/${row.shareEvent}`),
            },
          ]
        : []),
      { label: t('menu.copyId'), run: () => void copy(env, row.bech32) },
      mute(t('menu.mutePerson', { name: plainName(row.author) }), {
        k: 'person',
        pubkey: row.author.pubkey,
      }),
      mute(t('menu.muteThread'), { k: 'thread', id: row.id }),
      ...(bare
        ? []
        : pinItems(row, env, (on) => act(env, (as) => ({ a: 'pin', as, id: row.id, on }))).map(
            (item) => ({ ...item, off }),
          )),
      ...(bare ? [] : [mediaDeleteItem(row, env)].filter((item) => item !== null)),
      ...(row.mine.own && !bare
        ? [
            {
              label: t('menu.delete'),
              danger: !off,
              off,
              run: publish({ k: 'delete', id: row.id }),
            },
          ]
        : []),
    ];
  }
}
