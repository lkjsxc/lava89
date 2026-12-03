// The picks of Napplet Home: who among the people you follow reacted, as small faces and names, and the placeholder
// a pick shows while its manifest is still being read.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { avatar } from '../views/avatars.ts';
import { plainName } from '../views/parts.ts';
import type { Choice } from '../wm/launcher.ts';
import { personOf } from './napplet-catalog.ts';
import type { NappletReactions } from './napplet-reactions.ts';
import { choiceTarget, reactionKey } from './napplet-reaction-target.ts';
import type { NappletPick, NappletPicksSnapshot } from './napplet-picks.ts';

const FACES = 4;
const NAMES = 2;

/** Faces of the newest reactors, then their names clipped to one line, then how many more there are. */
export function reactorLine(pick: NappletPick, self: string): HTMLElement | null {
  const people = pick.reactors.filter((r) => r.pubkey !== self).map((r) => personOf(r.pubkey));
  if (!people.length) return null;
  const names = people.slice(0, NAMES).map((a) => plainName(a));
  const more = Math.max(pick.reactorCount, people.length) - names.length;
  const text = more > 0 ? `${names.join(', ')} +${more}` : names.join(', ');
  return h(
    'span',
    { class: 'napplet-reactors', title: text },
    h(
      'span',
      { class: 'napplet-faces', 'aria-hidden': 'true' },
      people.slice(0, FACES).map((a) => avatar(a, 'av xs')),
    ),
    h(
      'span',
      { class: 'muted clip', 'aria-label': t('napplets.reactedBy', { names: text }) },
      text,
    ),
  );
}

/** A pick whose napplet is not known yet: shown at once with who reacted, opened by nothing. */
export function loadingPick(pick: NappletPick, self: string): HTMLElement {
  return h(
    'div',
    { class: 'ncard napplet-card napplet-pending', 'aria-busy': 'true' },
    h(
      'div',
      { class: 'napplet-pick' },
      h('b', { class: 'faint' }, t('napplets.loadingPick')),
      reactorLine(pick, self),
    ),
  );
}

/** Stand-ins for picks that have not arrived yet, so the page does not jump when they do. */
export const pickShells = (n = 3): HTMLElement =>
  h(
    'div',
    { class: 'ngrid', 'aria-busy': 'true' },
    Array.from({ length: n }, () =>
      h(
        'div',
        { class: 'ncard napplet-card napplet-pending' },
        h('span', { class: 'napplet-shell' }),
      ),
    ),
  );

export type Hooks = {
  me: string;
  open(c: Choice): void;
  about(c: Choice, pick?: NappletPick): void;
  reactions: NappletReactions;
};
/** The featured band shows this many picks; every other section shows a few, and See all shows the rest. */
export const FEATURED = 3;
export const PREVIEW = 6;

/** A napplet: one press anywhere on its face opens it, Open says so, About stays beside it. A featured card is
 * larger and keeps two lines of what it is for. */
export function nappletCard(c: Choice, hooks: Hooks, pick?: NappletPick, big = false): HTMLElement {
  const launch = (): void => hooks.open(c);
  const target = choiceTarget(c);
  return h(
    'div',
    {
      class: big ? 'ncard napplet-card big' : 'ncard napplet-card',
      'data-ref': c.manifest?.reference,
    },
    h(
      'button',
      { type: 'button', class: 'napplet-pick', onclick: launch },
      h('b', null, c.title),
      c.author ? h('span', { class: 'muted clip', title: c.author }, c.author) : null,
      c.hint ? h('span', { class: 'faint napplet-desc', title: c.hint }, c.hint) : null,
      pick ? reactorLine(pick, hooks.me) : null,
    ),
    h(
      'div',
      { class: 'napplet-actions' },
      h('button', { type: 'button', class: 'btn primary', onclick: launch }, t('napplets.launch')),
      h(
        'button',
        { type: 'button', class: 'btn', onclick: () => hooks.about(c, pick) },
        t('napplet.about'),
      ),
      target ? hooks.reactions.controls(target, c.title) : null,
    ),
  );
}
export const dense = (items: readonly Node[]): HTMLElement | null =>
  items.length ? h('div', { class: 'ngrid napplet-dense' }, items) : null;

/** A section: its heading with a quiet See all (or Back once it is the whole page) that filters the page to it. */
export function sectionOf(
  title: string,
  body: Node | null,
  only: boolean,
  toggle: () => void,
): HTMLElement | null {
  return body
    ? h(
        'section',
        null,
        h(
          'div',
          { class: 'napplet-head' },
          h('h2', { class: 'napplet-section' }, title),
          h(
            'button',
            { type: 'button', class: 'napplet-all', onclick: toggle },
            t(only ? 'napplets.back' : 'napplets.seeAll'),
          ),
        ),
        body,
      )
    : null;
}

/** What people you follow reacted to: the page's first section, with one line of its own whenever it has no cards.
 * The first picks are the featured band (one scrolling row on a phone), the rest sit in the dense grid. */
export function pickedBody(
  reacted: NappletPicksSnapshot,
  all: readonly Choice[],
  narrowed: boolean,
  hooks: Hooks,
  everyone: boolean,
): HTMLElement | null {
  const status = (text: string): HTMLElement => h('p', { class: 'muted napplet-note' }, text);
  if (reacted.state === 'signed-out') return narrowed ? null : status(t('napplets.signedOut'));
  const byRef = new Map(
    all.flatMap((c) => {
      const target = choiceTarget(c);
      return target ? [[reactionKey(target), c] as const] : [];
    }),
  );
  const ready: [Choice, NappletPick][] = [];
  const pending: HTMLElement[] = [];
  for (const pick of reacted.picks) {
    if (pick.source !== 'reacted') continue;
    const c = byRef.get(pick.key);
    if (c) ready.push([c, pick]);
    else if (pick.resolution === 'loading' && !narrowed) pending.push(loadingPick(pick, hooks.me));
  }
  const featured = ready.slice(0, FEATURED).map(([c, pick]) => nappletCard(c, hooks, pick, true));
  const more = [
    ...ready.slice(FEATURED).map(([c, pick]) => nappletCard(c, hooks, pick)),
    ...pending,
  ];
  if (featured.length || more.length)
    return h(
      'div',
      null,
      featured.length ? h('div', { class: 'nfeature' }, featured) : null,
      dense(everyone ? more : more.slice(0, PREVIEW)),
      reacted.state === 'partial'
        ? h('p', { class: 'faint napplet-note' }, t('napplets.partial'))
        : null,
    );
  if (narrowed) return null;
  return reacted.state === 'loading' ? pickShells() : status(t('napplets.noReactions'));
}

/** One choice of a person or tag row. */
export const chipButton = (on: boolean, label: string, run: () => void): HTMLElement =>
  h(
    'button',
    { type: 'button', class: on ? 'pkind on' : 'pkind', 'aria-pressed': String(on), onclick: run },
    label,
  );

/** The tags shared by the most napplets, up to eight; the chosen one stays even when nothing carries it. */
export function topTags(all: readonly Choice[], chosen: string | undefined): [string, number][] {
  const count = new Map<string, number>();
  for (const c of all)
    for (const tag of new Set(c.manifest?.tags)) count.set(tag, (count.get(tag) ?? 0) + 1);
  if (chosen && !count.has(chosen)) count.set(chosen, 0);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
}

/** Each napplet shows once, in the first section that holds it: after the reacted picks come followed creators'
 * napplets, saved, your own, then everything else. */
export function partition(all: readonly Choice[], reactedKeys: ReadonlySet<string>, me: string) {
  const shown = new Set(reactedKeys);
  const take = (keep: (c: Choice) => boolean): Choice[] => {
    const out = all.filter((c) => {
      const target = choiceTarget(c);
      return keep(c) && !(target && shown.has(reactionKey(target)));
    });
    for (const c of out) {
      const target = choiceTarget(c);
      if (target) shown.add(reactionKey(target));
    }
    return out;
  };
  const followed = take((c) => !!c.manifest && c.manifest.author !== me);
  const saved = take((c) => !!c.saved);
  const yours = take((c) => !!me && c.manifest?.author === me);
  const others = take(() => true);
  return { followed, saved, yours, others };
}
