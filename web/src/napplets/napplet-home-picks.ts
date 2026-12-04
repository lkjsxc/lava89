import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { avatar } from '../views/avatars.ts';
import { plainName } from '../views/parts.ts';
import type { Choice } from '../wm/launcher.ts';
import { bundledNappletIdentity, personOf } from './napplet-catalog.ts';
import type { NappletPick, NappletPicksSnapshot } from './napplet-picks.ts';
import { nappletAddress } from './napplet-tab-target.ts';

export const choiceId = (choice: Choice): string | undefined =>
  choice.manifest?.id ?? bundledNappletIdentity(choice.state ?? {}).eventId;

export const choiceKey = (choice: Choice): string | undefined =>
  (choice.manifest
    ? nappletAddress(choice.manifest)
    : bundledNappletIdentity(choice.state ?? {}).address) ?? choiceId(choice);

export function reactorLine(pick: NappletPick, self: string): HTMLElement | null {
  const people = pick.reactors.filter((r) => r.pubkey !== self).map((r) => personOf(r.pubkey));
  if (!people.length) return null;
  const names = people.slice(0, 2).map((a) => plainName(a));
  const more = Math.max(pick.reactorCount, people.length) - names.length;
  const text = more > 0 ? `${names.join(', ')} +${more}` : names.join(', ');
  return h(
    'span',
    { class: 'napplet-reactors', title: text },
    h(
      'span',
      { class: 'napplet-faces', 'aria-hidden': 'true' },
      people.slice(0, 4).map((a) => avatar(a, 'av xs')),
    ),
    h(
      'span',
      { class: 'muted clip', 'aria-label': t('napplets.reactedBy', { names: text }) },
      text,
    ),
  );
}

export const chipButton = (on: boolean, label: string, run: () => void): HTMLElement =>
  h(
    'button',
    { type: 'button', class: on ? 'pkind on' : 'pkind', 'aria-pressed': String(on), onclick: run },
    label,
  );

/** The chosen tag stays even when nothing carries it. */
export function topTags(all: readonly Choice[], chosen: string | undefined): [string, number][] {
  const count = new Map<string, number>();
  for (const c of all)
    for (const tag of new Set(c.manifest?.tags)) count.set(tag, (count.get(tag) ?? 0) + 1);
  if (chosen && !count.has(chosen)) count.set(chosen, 0);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
}

export function partition(
  all: readonly Choice[],
  picks: readonly NappletPick[],
  followedAuthors: ReadonlySet<string>,
  me: string,
) {
  const available = new Map(all.map((choice) => [choiceKey(choice), choice]));
  const details = new Map<string, NappletPick>();
  const reacted = picks.flatMap((pick) => {
    const choice = pick.source === 'reacted' && available.get(pick.key);
    const id = choice && choiceId(choice);
    if (!choice || !id || choice.saved) return [];
    details.set(id, pick);
    available.delete(pick.key);
    return [choice];
  });
  const saved: Choice[] = [];
  const followed: Choice[] = [];
  const yours: Choice[] = [];
  const others: Choice[] = [];
  for (const choice of available.values()) {
    const author = choice.manifest?.author;
    if (choice.saved) saved.push(choice);
    else if (author && followedAuthors.has(author)) followed.push(choice);
    else if (author === me) yours.push(choice);
    else others.push(choice);
  }
  return { reacted, followed, saved, yours, others, details };
}

export function pickStatus(
  state: NappletPicksSnapshot['state'],
  narrowed: boolean,
  count: number,
): Key | undefined {
  if (state === 'partial') return 'napplets.partial';
  if (narrowed || count) return undefined;
  if (state === 'signed-out') return 'napplets.signedOut';
  return state === 'loading' ? 'feed.loading' : 'napplets.noReactions';
}

export function nappletSectionHeading(title: Key, run: () => void) {
  const toggle = h('button', { type: 'button', class: 'napplet-all', onclick: run });
  return {
    toggle,
    heading: h(
      'div',
      { class: 'napplet-head' },
      h('h2', { class: 'napplet-section' }, t(title)),
      toggle,
    ),
  };
}
