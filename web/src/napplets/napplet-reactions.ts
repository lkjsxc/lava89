// One bounded set of own-reaction subscriptions per mounted discovery page, About sheet or running tab.
// The engine projects the canonical napplet key, so different revisions share pressed state.
import type { NappletOwnReaction, NappletReactionTarget, Reaction } from '../engine/protocol.ts';
import type { Picked } from '../shared/emoji-used.ts';
import { h, setAttrs } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { ability, able, drawOff, failureText } from '../views/can.ts';
import {
  cancelHeldCountAction,
  countActionPending,
  onCountAction,
  withCountActions,
} from '../views/count-actions.ts';
import { publishCountAction } from '../views/count-publication.ts';
import { openEmojiPicker } from '../views/emoji-picker.ts';
import { emojiImg, toast, unicodeEmoji } from '../views/parts.ts';
import { holdToChoose, quickFace, quickMine, quickOf, quickText } from '../views/quick-reaction.ts';
import type { ViewEnv } from '../views/registry.ts';
import { MAX_OWN_REACTIONS, ownReactionFilters, reactionKey } from './napplet-reaction-target.ts';
import { nappletRead } from './napplet-reads.ts';

const BATCH = 16;
const MAX_TARGETS = 192;
const same = (a: Picked, b: Picked): boolean =>
  reactionLabel(a.emoji) === reactionLabel(b.emoji) && (a.url ?? '') === (b.url ?? '');
type Reader = { close(): void; rows: readonly NappletOwnReaction[] };

export function createNappletReactions(env: ViewEnv, owner: HTMLElement) {
  const controls = new Map<HTMLElement, { target: NappletReactionTarget; draw(): void }>();
  const reads = new Map<string, Reader>();
  // Accepted ids bridge the subscription's first patch, bounded like the own-reaction read.
  const accepted = new Map<string, { as: string; row: NappletOwnReaction }>();
  let account = '';
  let extra: NappletReactionTarget | undefined;
  let scheduled = false;
  let disposed = false;
  const repaint = (): void => controls.forEach(({ draw }) => draw());
  const clear = (): void => {
    reads.forEach(({ close }) => close());
    reads.clear();
  };
  const active = (): boolean => env.visible.get() && !document.hidden;
  const mine = (target: NappletReactionTarget): NappletOwnReaction[] => {
    const as = env.engine.me();
    const all = account === as ? [...reads.values()].flatMap((r) => r.rows) : [];
    for (const entry of accepted.values()) if (entry.as === as) all.push(entry.row);
    return [
      ...new Map(all.filter((r) => r.key === reactionKey(target)).map((r) => [r.id, r])).values(),
    ];
  };
  const actionKey = (target: NappletReactionTarget): string => `napplet:${reactionKey(target)}`;
  const pending = (target: NappletReactionTarget, picked: Picked): boolean =>
    countActionPending(env.engine.me(), actionKey(target), { ...picked, k: 'reaction' });
  const reactions = (target: NappletReactionTarget): readonly Reaction[] => {
    const own = mine(target).map((r) => ({ ...r, mine: true, count: 1 }));
    const unique = own.filter((r, i) => own.findIndex((v) => same(r, v)) === i);
    return withCountActions(
      {
        id: actionKey(target),
        mine: { reposted: false },
        counts: { reposts: 0, reactions: unique.length },
        reactions: unique as readonly Reaction[],
      },
      env.engine.me(),
    ).reactions;
  };
  const sync = (): void => {
    scheduled = false;
    if (disposed) return;
    const next = active() ? env.engine.me() : '';
    if (next !== account) {
      clear();
      account = next;
    }
    for (const node of controls.keys()) if (!node.isConnected) controls.delete(node);
    const targets = [extra, ...[...controls.values()].map((r) => r.target)].filter(
      (v): v is NappletReactionTarget => v !== undefined,
    );
    const wanted = new Map<string, NappletReactionTarget[]>();
    if (account) {
      // Stable sorting makes card reorderings reuse the same subscriptions.
      const sorted = [...new Map(targets.map((v) => [reactionKey(v), v])).values()]
        .sort((a, b) => reactionKey(a).localeCompare(reactionKey(b)))
        .slice(0, MAX_TARGETS);
      for (let i = 0; i < sorted.length; i += BATCH) {
        const batch = sorted.slice(i, i + BATCH);
        wanted.set(JSON.stringify(batch.map((v) => [reactionKey(v), v.id])), batch);
      }
    }
    for (const [key, read] of reads) {
      if (wanted.has(key)) continue;
      read.close();
      reads.delete(key);
    }
    for (const [key, batch] of wanted) {
      if (reads.has(key)) continue;
      const reader: Reader = { rows: [], close: () => {} };
      reads.set(key, reader);
      const me = account;
      reader.close = nappletRead(
        env.engine,
        {
          source: 'custom',
          account: me,
          applet: { filters: ownReactionFilters(me, batch), events: true },
        },
        MAX_OWN_REACTIONS * 2,
        (rows) => {
          if (account !== me || reads.get(key) !== reader) return;
          reader.rows = rows.flatMap((row) =>
            row.kind === 'applet-event' && row.event?.pubkey === me && row.nappletReaction
              ? [row.nappletReaction]
              : [],
          );
          for (const row of reader.rows) accepted.delete(row.id);
          repaint();
        },
        owner,
      );
    }
    repaint();
  };
  const schedule = (): void => {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(sync);
  };
  const failed = (r: Awaited<ReturnType<typeof env.engine.act>>): void => {
    if (!r.ok) toast(env.layer, failureText(r.error));
  };
  const react = (target: NappletReactionTarget, picked: Picked): void => {
    if (!able(env)) return;
    const key = actionKey(target);
    const as = env.engine.me();
    const current = reactions(target).find((r) => same(r, picked));
    const what = { k: 'reaction' as const, ...(current ?? picked) };
    if (current) {
      if (cancelHeldCountAction(as, key, what)) return;
      const ids = mine(target)
        .filter((r) => same(r, current))
        .map((r) => r.id);
      if (ids.length)
        publishCountAction(
          env,
          key,
          what,
          { a: 'publish', as, what: { k: 'nappletUnreact', ids } },
          (r) => {
            failed(r);
            if (r.ok) for (const id of ids) accepted.delete(id);
          },
          true,
        );
      return;
    }
    publishCountAction(
      env,
      key,
      what,
      {
        a: 'publish',
        as,
        what: {
          k: 'nappletReaction',
          target,
          emoji: picked.emoji,
          url: picked.url,
          address: picked.address,
        },
      },
      (r) => {
        failed(r);
        if (!r.ok || !r.id || disposed || mine(target).some((row) => row.id === r.id)) return;
        accepted.set(r.id, { as, row: { ...picked, id: r.id, key: reactionKey(target) } });
        if (accepted.size > MAX_OWN_REACTIONS) accepted.delete(accepted.keys().next().value ?? '');
      },
    );
  };
  const toggle = (target: NappletReactionTarget): void => react(target, quickOf(env));
  const picker = (target: NappletReactionTarget, anchor: HTMLElement): void => {
    if (able(env)) openEmojiPicker(env, anchor, (p) => react(target, p));
  };
  const pressed = (target: NappletReactionTarget): boolean =>
    !!quickMine(reactions(target), quickOf(env));
  const controlsFor = (
    target: NappletReactionTarget,
    title: string,
    chips = false,
  ): HTMLElement => {
    const quick = h('button', {
      type: 'button',
      class: 'actx-btn napplet-quick',
      'aria-label': t('napplet.reactTo', { name: title }),
      onclick: (e) => void ((e as MouseEvent).detail <= 1 && toggle(target)),
    });
    holdToChoose(quick, env);
    const smile = h(
      'button',
      {
        type: 'button',
        class: 'actx-btn napplet-smile',
        'aria-label': t('emoji.pick'),
        title: t('emoji.pick'),
        onclick: () => picker(target, smile),
      },
      icon('smile'),
    );
    const own = h('span', { class: 'napplet-own' });
    const wrap = h(
      'span',
      { class: 'napplet-reaction-controls' },
      quick,
      smile,
      chips ? own : null,
    );
    let face = '';
    let chipKey = '';
    const draw = (): void => {
      const q = quickOf(env);
      const next = JSON.stringify(q);
      if (face !== next) {
        face = next;
        quick.replaceChildren(quickFace(q));
      }
      const current = reactions(target);
      const shown = quickMine(current, q);
      const on = !!shown;
      quick.classList.toggle('on', on);
      setAttrs(quick, { 'aria-pressed': on, 'aria-busy': pending(target, q) ? true : null });
      quick.title = on ? t('napplet.removeLike') : t('napplet.reactTo', { name: title });
      drawOff(quick, ability(env.engine));
      drawOff(smile, ability(env.engine));
      if (chips) {
        // The pressed quick button already represents this reaction in About.
        const others = current.filter((r) => r !== shown);
        const next = JSON.stringify(others.map((r) => [r, pending(target, r)]));
        if (next !== chipKey) {
          chipKey = next;
          own.replaceChildren(
            ...others.map((r) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'rchip on',
                  'aria-pressed': 'true',
                  'aria-busy': pending(target, r) ? true : null,
                  'aria-label': quickText(r),
                  onclick: (e) => void ((e as MouseEvent).detail <= 1 && react(target, r)),
                },
                r.url ? emojiImg(r.emoji, r.url, false, r) : unicodeEmoji(reactionLabel(r.emoji)),
              ),
            ),
          );
        }
      }
    };
    controls.set(wrap, { target, draw });
    draw();
    schedule();
    return wrap;
  };
  const off = [
    env.visible.subscribe(schedule),
    env.engine.accounts.subscribe(schedule),
    env.settings.subscribe(repaint),
    onCountAction(repaint),
  ];
  document.addEventListener('visibilitychange', schedule);
  return {
    controls: controlsFor,
    pressed,
    toggle,
    picker,
    target(value?: NappletReactionTarget) {
      extra = value;
      schedule();
    },
    sync: schedule,
    dispose() {
      disposed = true;
      clear();
      accepted.clear();
      controls.clear();
      off.forEach((fn) => fn());
      document.removeEventListener('visibilitychange', schedule);
    },
  };
}
export type NappletReactions = ReturnType<typeof createNappletReactions>;
