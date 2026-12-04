import type { Author, NoteRow } from '../engine/protocol.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { how, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { type StampOptions, stampTime } from './stamp-time.ts';
export const homeTitle = (name: string): string => t('home.theirs', { name });
/** A moment tab (interface-moment.md C4) is Their Home around one time, named by the author and that local time. */
export const momentTitle = (name: string, at: number): string =>
  t('moment.title', { name, time: `${dayOf(at)} ${clockOf(at)}` });

export type MomentTarget = { actor: Author | undefined; at: number; pending?: boolean };

export const noteMoment = (row: NoteRow): MomentTarget => ({
  actor: row.author,
  at: row.postAt ?? row.at,
  pending: row.pending,
});

function momentAction({ actor, at, pending }: MomentTarget, env: ViewEnv) {
  if ((env.engine.info?.get()?.version ?? 0) < 15 || pending || !actor) return undefined;
  return (e?: MouseEvent): void => {
    e?.stopPropagation();
    const state = { pubkey: actor.pubkey, at, title: momentTitle(plainName(actor), at) };
    env.open('their-home', state, e ? how(e) : undefined);
  };
}

export function momentMenuItem(target: MomentTarget, env: ViewEnv): MenuItem | undefined {
  const run = momentAction(target, env);
  return run && { label: t('menu.moment'), run };
}

/** A moment menu for action rows that have no other menu commands. */
export function momentMenuButton(
  target: MomentTarget,
  env: ViewEnv,
  previous?: HTMLButtonElement | null,
): HTMLButtonElement | null {
  const item = momentMenuItem(target, env);
  if (!item) return null;
  const label = t('act.more');
  const button =
    previous ??
    h(
      'button',
      {
        class: 'actx actx-btn actx-more',
        type: 'button',
        'aria-haspopup': 'menu',
      },
      icon('more'),
    );
  button.title = label;
  button.setAttribute('aria-label', label);
  button.onclick = (e) => {
    e.stopPropagation();
    openMenu(env.layer, button, [item], { followRow: true });
  };
  return button;
}

/** A note's time: where the engine serves time windows, a quiet button that opens the author's Home at that time
 * in a tab of its own (the text still opens the thread); otherwise the plain time. */
export function momentTime(
  target: MomentTarget,
  env: ViewEnv,
  options: StampOptions & { latest?: boolean; previous?: Element | null } = {},
): HTMLElement {
  const { actor, at } = target;
  const button = options.previous instanceof HTMLButtonElement ? options.previous : undefined;
  const was = button?.firstElementChild ?? options.previous;
  const name = actor ? plainName(actor) : '';
  const title =
    options.latest && actor ? t('time.latest', { name, time: fullTime(at) }) : undefined;
  const next = stampTime(at, env, { ...options, title });
  const time = was instanceof HTMLTimeElement ? was : next;
  if (time !== next && !time.isEqualNode(next)) {
    time.title = next.title;
    if (next.dataset.relativeAt !== undefined) time.dataset.relativeAt = next.dataset.relativeAt;
    else delete time.dataset.relativeAt;
    time.replaceChildren(...next.childNodes);
  }
  const open = momentAction(target, env);
  if (!open) return time;
  const el = button ?? h('button', { class: 'tmoment', type: 'button' }, time);
  if (time.parentElement !== el) el.replaceChildren(time);
  el.title = time.title;
  el.setAttribute('aria-label', t('moment.press', { time: `${dayOf(at)} ${clockOf(at)}`, name }));
  el.onclick = open;
  el.onauxclick = (e) => void (e.button === 1 && open(e));
  el.onmousedown = (e) => void (e.button === 1 && e.preventDefault());
  return el;
}
export const openTheirHome = (env: ViewEnv, author: Author): void =>
  env.open('their-home', { pubkey: author.pubkey, title: homeTitle(plainName(author)) });

export function watchHomeTitle(
  env: ViewEnv,
  state: { pubkey?: string; ref?: string; title?: string; at?: number },
  save: () => void,
  met?: (author: Author) => void,
): () => void {
  const sub = env.engine.open(
    { source: 'people', ...(state.pubkey ? { authors: [state.pubkey] } : { ref: state.ref }) },
    {
      rows: (rows) => {
        const row = rows[0];
        if (row && 'author' in row && row.author) {
          const name = plainName(row.author);
          state.title =
            typeof state.at === 'number' ? momentTitle(name, state.at) : homeTitle(name);
          met?.(row.author);
          save();
          env.setTitle(state.title);
        }
      },
      patch: () => sub.window('top', 0, 1),
    },
  );
  sub.window('top', 0, 1);
  sub.visible(env.visible.get());
  const off = env.visible.subscribe((on) => sub.visible(on));
  return () => {
    off();
    sub.close();
  };
}
