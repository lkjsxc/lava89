import type { Query, SubState } from '../protocol.ts';
import { PEOPLE, type Person } from './people.ts';
import { matchesLanguage } from './search.ts';
import type { MNote, World } from './world.ts';

/** Whether `typed` (a name, a handle, an npub, a NIP-05 name) names this person. */
export const named = (p: Person, typed: string): boolean => {
  const x = typed.toLowerCase();
  const a = p.author;
  return (
    a.npub === x ||
    p.handle === x ||
    a.name.toLowerCase().includes(x) ||
    (a.nip05 ?? '').toLowerCase().startsWith(x)
  );
};

function resolve(w: World, q: Query, value: string): Person[] {
  const v = value.toLowerCase().replace(/^nostr:/, '');
  if (v === 'me') return PEOPLE.filter((p) => p.author.pubkey === q.account);
  if (v === 'follows')
    return q.account ? PEOPLE.filter((p) => w.state.following.has(p.author.pubkey)) : [];
  const found = PEOPLE.filter((p) => named(p, v));
  const exact = found.filter((p) =>
    [p.handle, p.author.name, p.author.nip05].some((s) => s?.toLowerCase() === v),
  );
  return exact.length ? exact : found;
}

export function searchEvidence(w: World, q: Query): Pick<SubState, 'searchPeople'> {
  if (q.source !== 'search') return {};
  const searchPeople: NonNullable<SubState['searchPeople']>[number][] = [];
  for (const { key, values } of q.terms ?? []) {
    if (key !== 'from' && key !== 'to') continue;
    for (const value of values) {
      const matches = resolve(w, q, value);
      searchPeople.push({
        key,
        value,
        count: matches.length,
        authors: matches.slice(0, 6).map((p) => p.author),
      });
      if (searchPeople.length === 120) return { searchPeople };
    }
  }
  return searchPeople.length ? { searchPeople } : {};
}

export function matchesTerms(w: World, q: Query, n: MNote): boolean {
  const terms = q.terms ?? [];
  const kind = n.eventKind === 30023 ? 'article' : n.re ? 'reply' : 'post';
  const matches = (key: (typeof terms)[number]['key'], value: string): boolean => {
    const v = value.toLowerCase();
    switch (key) {
      case 'text':
        return n.text.toLowerCase().includes(v);
      case 'from':
        return resolve(w, q, v).includes(n.by);
      case 'to':
        return resolve(w, q, v).some(
          (p) =>
            n.segments.some((s) => s.k === 'mention' && s.pubkey === p.author.pubkey) ||
            (n.re && w.notes.some((parent) => parent.id === n.re && parent.by === p)),
        );
      case 'tag':
        return (
          n.segments.some((s) => s.k === 'hashtag' && s.tag.toLowerCase() === v) ||
          Boolean(n.article?.topics.some((tag) => tag.toLowerCase() === v))
        );
      case 'is':
        return v === 'repost' ? n.reposts.length > 0 : kind === v;
      case 'lang':
        return matchesLanguage(n, [v]);
      case 'has':
        return v === 'link'
          ? n.segments.some((s) => s.k === 'link')
          : n.media.some((m) => v === 'media' || m.type === v);
      case 'since':
        return n.at >= Number(v);
      case 'until':
        return n.at <= Number(v);
    }
  };
  return terms.every(({ key, values, not }) => {
    const match = (value: string) => matches(key, value);
    if (!not && (key === 'from' || key === 'is' || key === 'lang'))
      return terms.some((t) => !t.not && key === t.key && t.values.some(match));
    return values.some(match) !== not;
  });
}
