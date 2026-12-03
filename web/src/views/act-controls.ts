// React and repost on a reaction or a repost itself (owner, 2026-12-03). Like (the quick reaction), the emoji picker,
// Repost and then ⋯ sit at the end of the single row that shows the act (a notification, an Activity row, the act
// context line, a reactor), and act on THAT act's exact event id (`ActRef.id`), never on the note under it. ⋯ opens the
// act itself and offers what a note's ⋯ offers that applies to an act (owner: 「like絵文字リポストの並びに３点が一番右に」).
// Presses are held for Undo like a note's (held.ts); the pressed state and counts come from `act.mine` / `act.counts`
// plus what still waits there.
import type { ActRef } from '../engine/protocol.ts';
import { countText } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { noteRef } from '../shared/note-id.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { ability, abilityText, able, failureText } from './can.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { type HeldWhat, hold, onHeld, unhold, withHeld } from './held.ts';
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

/** What the act's ⋯ offers: open the act itself, copy its link and id, mute who did it. */
export function actMenuItems(target: ActRef, env: ViewEnv): MenuItem[] {
  const ref = noteRef(target.id);
  const signedIn = ability(env.engine) !== 'signed-out';
  return [
    {
      label: t('actx.open', { what: t(`actx.what.${target.type}`) }),
      run: () => env.open('thread', { id: target.id }),
    },
    ...(ref
      ? [
          { label: t('menu.copyLink'), run: () => void copy(env, `${location.origin}/n/${ref}`) },
          { label: t('actx.copyId'), run: () => void copy(env, ref) },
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

/** One act's controls, or disabled ones when the row has no exact id (an old cache), never aimed at the note. */
export function actControls(
  target: ActRef | null | undefined,
  env: ViewEnv,
  at: 'row' | 'line' = 'row',
): HTMLElement {
  const wrap = h('span', { class: `actx actx-${at}` });
  const draw = (): void => {
    const id = target?.id;
    const live = id ? withHeld({ ...target, id }) : undefined;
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
      run: (el: HTMLElement) => void,
      reads = false,
    ): HTMLElement => {
      // ⋯ only reads (open, copy): it works signed out and read-only; only a row without an exact id has nothing.
      const dead = reads ? !live : off;
      return h(
        'button',
        {
          class: `actx-btn actx-${kind}${on ? ' on' : ''}${dead ? ' off' : ''}`,
          title: label,
          'aria-label': label,
          'aria-pressed': reads ? null : on,
          'aria-haspopup': reads ? 'menu' : null,
          'aria-disabled': dead ? true : null,
          'data-act': id ?? '',
          onclick: (e: Event) => {
            e.stopPropagation();
            if (!live || id === undefined) return void toast(env.layer, t('actx.noid'));
            if (dead) return void able(env);
            run(e.currentTarget as HTMLElement);
          },
        },
        typeof face === 'string' ? icon(face) : face,
        count ? h('span', null, countText(count, false, getLang())) : null,
      );
    };
    const send = (what: HeldWhat, said: string): void => {
      if (!id || !able(env)) return;
      hold(
        id,
        env.engine.me(),
        what,
        (a) => env.engine.act(a),
        (r) => void (!r.ok && toast(env.layer, failureText(r.error))),
      );
      toast(env.layer, said, () => void unhold(id, what));
    };
    const react = (emoji: string, url?: string, address?: string, set?: string): void => {
      if (!id) return;
      const held: HeldWhat = {
        k: 'reaction',
        emoji,
        url,
        ...(address ? { address } : {}),
        ...(set ? { set } : {}),
      };
      send(held, t('undo.reacted', { emoji: url ? `:${emoji.replace(/:/g, '')}:` : emoji }));
    };
    const unreact = (emoji: string, url?: string): void => {
      // The reader's own reaction as it was sent (`+` for a like made elsewhere).
      if (!id || unhold(id, { k: 'reaction', emoji, url })) return;
      void publishAct(env, (as) => ({
        a: 'publish',
        as,
        what: { k: 'delete', id, of: 'reaction', emoji, url: url ?? '' },
      }));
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
      () =>
        likes
          ? unreact(likes.emoji, likes.url)
          : react(quick.emoji, quick.url, quick.address, quick.set),
    );
    holdToChoose(like, env);
    wrap.replaceChildren(
      like,
      button('pick', 'smile', say('actx.react'), 0, false, (el) =>
        openEmojiPicker(env, el, (p) => react(p.emoji, p.url, p.address, p.set)),
      ),
      button(
        'repost',
        'repost',
        say(reposted ? 'actx.unrepost' : 'actx.repost'),
        live?.counts.reposts ?? 0,
        reposted,
        () => {
          if (!id) return;
          if (!reposted) return send({ k: 'repost' }, t('undo.reposted'));
          if (unhold(id, { k: 'repost' })) return;
          void publishAct(env, (as) => ({
            a: 'publish',
            as,
            what: { k: 'delete', id, of: 'repost' },
          }));
        },
      ),
      button(
        'more',
        'more',
        t('act.more'),
        0,
        false,
        (el) =>
          target
            ? openMenu(env.layer, el, actMenuItems(target, env), { followRow: true })
            : undefined,
        true,
      ),
    );
  };
  draw();
  // Held presses change the pressed state at once, a new quick reaction the Like button. The watchers leave when
  // their row has been drawn away.
  let seen = false;
  let quick = JSON.stringify(quickOf(env));
  const stop = (): void => (offHeld(), offSettings());
  const redraw = (): void => {
    if (wrap.isConnected) seen = true;
    else if (seen) return void stop();
    draw();
  };
  const offHeld = onHeld(redraw);
  const offSettings = env.settings.subscribe(() => {
    const now = JSON.stringify(quickOf(env));
    if (now !== quick) (quick = now), redraw();
  });
  return wrap;
}
