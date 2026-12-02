// React and repost on a reaction or a repost itself (owner, 2026-12-03). Two compact buttons and the emoji picker sit at
// the end of the single row that shows the act (a notification, an Activity row, the act context line, a reactor), and
// act on THAT act's exact event id (`ActRef.id`), never on the note under it. Presses are held for Undo like a note's
// (held.ts); the pressed state and counts come from `act.mine` / `act.counts` plus what still waits there.
import type { ActRef } from '../engine/protocol.ts';
import { countText } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { ability, abilityText, able, failureText } from './can.ts';
import { openEmojiPicker } from './emoji-picker.ts';
import { type HeldWhat, hold, onHeld, unhold, withHeld } from './held.ts';
import { act as publishAct } from './note-actions.ts';
import { plainName, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const HEART = '❤️';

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
    const say = (key: 'actx.react' | 'actx.repost' | 'actx.unrepost'): string => {
      const text = t(key, { name, what });
      return !live
        ? `${text}: ${t('actx.noid')}`
        : can !== 'ok'
          ? `${text}: ${abilityText(can)}`
          : text;
    };
    const likes = live?.reactions.find((r) => r.emoji === HEART && !r.url);
    const reposted = live?.mine.reposted ?? false;
    const button = (
      kind: string,
      name: 'heart' | 'smile' | 'repost',
      label: string,
      count: number,
      on: boolean,
      run: (el: HTMLElement) => void,
    ): HTMLElement =>
      h(
        'button',
        {
          class: `actx-btn actx-${kind}${on ? ' on' : ''}${off ? ' off' : ''}`,
          title: label,
          'aria-label': label,
          'aria-pressed': on,
          'aria-disabled': off ? true : null,
          'data-act': id ?? '',
          onclick: (e: Event) => {
            e.stopPropagation();
            if (!live || id === undefined) return void toast(env.layer, t('actx.noid'));
            if (off) return void able(env);
            run(e.currentTarget as HTMLElement);
          },
        },
        icon(name),
        count ? h('span', null, countText(count, false, getLang())) : null,
      );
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
      if (!id || unhold(id, { k: 'reaction', emoji, url })) return;
      void publishAct(env, (as) => ({
        a: 'publish',
        as,
        what: { k: 'delete', id, of: 'reaction', emoji, url: url ?? '' },
      }));
    };
    wrap.replaceChildren(
      button(
        'react',
        'heart',
        say('actx.react'),
        live?.counts.reactions ?? 0,
        Boolean(likes?.mine),
        () => (likes?.mine ? unreact(HEART) : react(HEART)),
      ),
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
    );
  };
  draw();
  // Held presses change the pressed state at once. The watcher leaves when its row has been drawn away.
  let seen = false;
  const stop = onHeld(() => {
    if (wrap.isConnected) seen = true;
    else if (seen) return void stop();
    draw();
  });
  return wrap;
}
