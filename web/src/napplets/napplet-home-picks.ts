// The picks of Napplet Home: who among the people you follow reacted, as small faces and names, and the placeholder
// a pick shows while its manifest is still being read.
import type { Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { avatar } from '../views/avatars.ts';
import { plainName } from '../views/parts.ts';
import type { Choice } from '../wm/launcher.ts';
import type { NappletPick, NappletPicksSnapshot } from './napplet-picks.ts';

const FACES = 4;
const NAMES = 2;

const person = (pubkey: string): Author =>
  knownPerson(pubkey) ?? { pubkey, npub: '', name: pubkey.slice(0, 8), picture: undefined };

/** Faces of the newest reactors, then their names clipped to one line, then how many more there are. */
export function reactorLine(pick: NappletPick, self: string): HTMLElement | null {
  const people = pick.reactors.filter((r) => r.pubkey !== self).map((r) => person(r.pubkey));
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

/** What people you follow reacted to: the page's first section, with one line of its own whenever it has no cards. */
export function pickedSection(
  reacted: NappletPicksSnapshot,
  all: readonly Choice[],
  narrowed: boolean,
  me: string,
  card: (c: Choice, pick: NappletPick) => HTMLElement,
  section: (title: string, body: Node | null) => HTMLElement | null,
  grid: (items: readonly Node[]) => HTMLElement | null,
): HTMLElement | null {
  const heading = t('napplets.reacted');
  const status = (text: string): HTMLElement => h('p', { class: 'muted napplet-note' }, text);
  if (reacted.state === 'signed-out')
    return narrowed ? null : section(heading, status(t('napplets.signedOut')));
  const byRef = new Map(
    all.flatMap((c) => (c.manifest ? [[c.manifest.reference, c] as const] : [])),
  );
  const cards = reacted.picks.flatMap((pick) => {
    if (pick.source !== 'reacted') return [];
    const c = byRef.get(pick.key);
    if (c) return [card(c, pick)];
    return pick.resolution === 'loading' && !narrowed ? [loadingPick(pick, me)] : [];
  });
  if (cards.length)
    return section(
      heading,
      h(
        'div',
        null,
        grid(cards),
        reacted.state === 'partial'
          ? h('p', { class: 'faint napplet-note' }, t('napplets.partial'))
          : null,
      ),
    );
  if (narrowed) return null;
  if (reacted.state === 'loading') return section(heading, pickShells());
  return section(heading, status(t('napplets.noReactions')));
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
