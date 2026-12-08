// React and repost on a reaction or a repost itself (owner, 2026-12-03). Like (the quick reaction), the emoji picker,
// Repost and then ⋯ sit at the end of the single row that shows the act (a notification, an Activity row, the act
// context line, a reactor), and act on THAT act's exact event id (`ActRef.id`), never on the note under it. ⋯ opens the
// act itself and offers what a note's ⋯ offers that applies to an act (owner: 「like絵文字リポストの並びに３点が一番右に」).
// Pressed state and counts include publications still awaiting the engine's result.
import type { Action, ActRef } from '../engine/protocol.ts';
import { countText } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { noteRef } from '../shared/note-id.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { ability, abilityText, able, failureText } from './can.ts';
import {
  applyCountAction,
  type CountAction,
  countActionPending,
  countPublication,
  onCountAction,
  withCountActions,
} from './count-actions.ts';
import { publishCountAction } from './count-publication.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { openEventItem } from './event-open.ts';
import { actionWhat } from './failure-words.ts';
import { act as publishAct } from './note-actions.ts';
import { copy, plainName, toast } from './parts.ts';
import {
  holdToChoose,
  isHeart,
  quickFace,
  quickMine,
  quickOf,
  quickText,
} from './quick-reaction.ts';
import type { ViewEnv } from './registry.ts';
import { type MomentTarget, momentMenuItem } from './their-home.ts';

/** What the act's ⋯ offers: open the act itself, copy its link and id, mute who did it. */
export function actMenuItems(target: ActRef, env: ViewEnv, moment?: MenuItem): MenuItem[] {
  const ref = noteRef(target.id);
  const signedIn = ability(env.engine) !== 'signed-out';
  return [
    openEventItem(env, target.id, `actx.what.${target.type}`),
    ...(moment ? [moment] : []),
    ...(ref
      ? [
          {
            label: t('menu.copyLink'),
            run: () => void copy(env, `${location.origin}/n/${ref}`),
            sep: Boolean(moment),
          },
          { label: t('menu.copyId'), run: () => void copy(env, target.id) },
          { label: t('menu.openJson'), run: () => env.open('event-json', { id: target.id }) },
        ]
      : []),
    ...(signedIn
      ? [
          {
            label: t('menu.mutePerson', { name: plainName(target.actor) }),
            off: ability(env.engine) !== 'ok',
            run: () =>
              void publishAct(env, (as) => ({
                a: 'mute',
                as,
                target: { k: 'person', pubkey: target.actor.pubkey },
                on: true,
              })),
          },
        ]
      : []),
  ];
}

/** Controls for the act itself. An old cache may only have enough information to open its moment. */
export function actControls(
  target: ActRef | null | undefined,
  env: ViewEnv,
  options: {
    placement?: 'row' | 'line';
    refresh?: (id: string) => void;
    moment?: MomentTarget;
  } = {},
): HTMLElement {
  const { placement = 'row', refresh, moment } = options;
  const wrap = h('span', { class: `actx actx-${placement}` });
  let confirmed = target;
  const draw = (): void => {
    const id = confirmed?.id;
    const momentItem = moment && momentMenuItem(moment, env);
    const as = env.engine.accounts.get().active ?? '';
    const live = id && confirmed ? withCountActions(confirmed, as) : undefined;
    const can = ability(env.engine);
    const off = !live || can !== 'ok';
    const name = target ? plainName(target.actor) : '';
    const what = target ? t(`actx.what.${target.type}`) : '';
    const quick = quickOf(env);
    const say = (
      key: 'actx.react' | 'actx.repost' | 'actx.unrepost',
      text = t(key, { name, what }),
    ): string =>
      !live ? `${text}: ${t('actx.noid')}` : can !== 'ok' ? `${text}: ${abilityText(can)}` : text;
    const likes = live ? quickMine(live.reactions, quick) : undefined;
    const reposted = live?.mine.reposted ?? false;
    const button = (
      kind: string,
      face: 'smile' | 'repost' | 'more' | Element,
      label: string,
      count: number,
      on: boolean,
      run: (el: HTMLElement, event: MouseEvent) => void,
      reads = false,
      pending = false,
    ): HTMLElement => {
      const dead = reads ? !live && !momentItem : off;
      return h(
        'button',
        {
          class: `actx-btn actx-${kind}${on ? ' on' : ''}${dead ? ' off' : ''}`,
          title: label,
          'aria-label': label,
          'aria-pressed': reads ? null : on,
          'aria-haspopup': reads ? 'menu' : null,
          'aria-disabled': dead ? true : null,
          'aria-busy': pending ? true : null,
          'data-act': id ?? '',
          onclick: (e: Event) => {
            e.stopPropagation();
            if (reads && !dead) return run(e.currentTarget as HTMLElement, e as MouseEvent);
            guarded(() => run(e.currentTarget as HTMLElement, e as MouseEvent));
          },
        },
        typeof face === 'string' ? icon(face) : face,
        count ? h('span', null, countText(count, false, getLang())) : null,
      );
    };
    const guarded = (run: () => void): void => {
      if (!live || id === undefined) return void toast(env.layer, t('actx.noid'));
      if (off) return void able(env);
      run();
    };
    const send = (what: CountAction, removing = false): void => {
      if (!id || !able(env)) return;
      watchActions();
      const account = env.engine.me();
      const action: Action = {
        a: 'publish',
        as: account,
        what: countPublication(id, what, removing),
      };
      publishCountAction(
        env,
        id,
        what,
        action,
        (r) => {
          if (!r.ok) return void toast(env.layer, failureText(r.error, actionWhat(action)));
          if (!refresh || !wrap.isConnected || env.engine.me() !== account) return;
          // Disclosure rows are finite reads. Keep the accepted mark while that page refreshes.
          if (confirmed && !removing) confirmed = applyCountAction(confirmed, what);
          refresh(id);
        },
        removing,
      );
    };
    const react = (emoji: string, url?: string, address?: string, set?: string): void => {
      send({ k: 'reaction', emoji, url, address, set });
    };
    const unreact = (emoji: string, url?: string): void => {
      // The reader's own reaction as it was sent (`+` for a like made elsewhere).
      send({ k: 'reaction', emoji, url }, true);
    };
    const like = button(
      `react${isHeart(quick) ? '' : ' qpick'}`,
      quickFace(quick),
      say(
        'actx.react',
        isHeart(quick) ? undefined : `${t('actx.react', { name, what })} ${quickText(quick)}`,
      ),
      live?.counts.reactions ?? 0,
      Boolean(likes),
      (_, e) => {
        if (e.detail > 1) return;
        if (likes) unreact(likes.emoji, likes.url);
        else react(quick.emoji, quick.url, quick.address, quick.set);
      },
      false,
      id !== undefined && countActionPending(as, id, { ...quick, k: 'reaction' }),
    );
    holdToChoose(like, env);
    const pickAt = (el: HTMLElement): void =>
      openEmojiPicker(env, el, (p) => react(p.emoji, p.url, p.address, p.set));
    const repost = button(
      'repost',
      'repost',
      say(reposted ? 'actx.unrepost' : 'actx.repost'),
      live?.counts.reposts ?? 0,
      reposted,
      (_, e) => {
        if (!id || e.detail > 1) return;
        send({ k: 'repost' }, reposted);
      },
      false,
      id !== undefined && countActionPending(as, id, { k: 'repost' }),
    );
    wrap.replaceChildren(
      like,
      button('pick', 'smile', say('actx.react'), 0, false, pickAt),
      repost,
      button(
        'more',
        'more',
        t('act.more'),
        0,
        false,
        (el) => {
          const items = target?.id
            ? actMenuItems(target, env, momentItem)
            : momentItem
              ? [momentItem]
              : [];
          // On a phone a notification's repost line folds React, Emoji and Repost into ⋯ (notes.css); then ⋯ holds them.
          const folded = getComputedStyle(like).display === 'none';
          const acts: MenuItem[] = folded
            ? [
                { label: like.title, off, run: () => like.click() },
                { label: t('emoji.pick'), off, run: () => guarded(() => pickAt(el)) },
                { label: repost.title, off, run: () => repost.click() },
              ]
            : [];
          const rest =
            acts.length && items[0] ? [{ ...items[0], sep: true }, ...items.slice(1)] : items;
          openMenu(env.layer, el, [...acts, ...rest], { followRow: true });
        },
        true,
      ),
    );
  };
  draw();
  // Pending publications change the pressed state at once, a new quick reaction the Like button. The watchers leave when
  // their row has been drawn away.
  let seen = false;
  let quick = JSON.stringify(quickOf(env));
  let offActions: (() => void) | undefined;
  const stop = (): void => {
    offActions?.();
    offActions = undefined;
    offSettings();
  };
  const redraw = (): void => {
    if (wrap.isConnected) seen = true;
    else if (seen) return void stop();
    draw();
  };
  // A cached row can reattach after its watcher stopped. A press resumes its pending updates.
  const watchActions = (): void => {
    offActions ??= onCountAction((as, id) => {
      if (!wrap.isConnected && seen) stop();
      else if (id === target?.id && as === env.engine.accounts.get().active) redraw();
    });
  };
  watchActions();
  const offSettings = env.settings.subscribe(() => {
    const now = JSON.stringify(quickOf(env));
    if (now !== quick) (quick = now), redraw();
  });
  queueMicrotask(() => {
    if (wrap.isConnected) seen = true;
    else stop();
  });
  return wrap;
}
