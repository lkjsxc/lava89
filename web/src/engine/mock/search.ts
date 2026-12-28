import type { Query, Row } from '../protocol.ts';
import { byRef, PEOPLE, type Person } from './people.ts';
import { petname } from './petnames.ts';
import type { Entry } from './query.ts';
import { personRow } from './rows.ts';
import type { MNote, World } from './world.ts';

const fold = (value: string): string => value.normalize('NFKC').toLowerCase();
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const fixed = (row: Row): Entry => ({ key: row.key, row: () => row });

export function explicitPeople(w: World, q: Query, me: string): Entry[] {
  const norm = (s: string) => s.normalize('NFKC').toLowerCase();
  const needle = norm(q.text ?? '');
  const thread = w.notes
    .filter((n) => n.id === q.id || n.re === q.id)
    .map((n) => n.by.author.pubkey);
  // A bare @ (empty text, as in the engine): the target's author, the thread's people, then follows; never me.
  if (!q.authors && !q.ref && q.text === '') {
    const target = w.notes.find((n) => n.id === q.id)?.by.author.pubkey;
    const rank = (p: Person) =>
      p.author.pubkey === target ? 0 : thread.includes(p.author.pubkey) ? 1 : 2;
    return PEOPLE.filter(
      (p) =>
        p.author.pubkey !== me &&
        (thread.includes(p.author.pubkey) || w.state.following.has(p.author.pubkey)),
    )
      .sort((a, b) => rank(a) - rank(b) || norm(a.author.name).localeCompare(norm(b.author.name)))
      .slice(0, 6)
      .map((p) => fixed(personRow(w, p, me)));
  }
  return PEOPLE.filter((p) =>
    q.authors
      ? q.authors.includes(p.author.pubkey)
      : q.ref
        ? byRef(q.ref.replace(/^nostr:/, '')) === p
        : !!needle &&
          [p.author.name, p.handle, p.author.nip05 ?? '', petname(w, me, p.author.pubkey)].some(
            (v) => norm(v).includes(needle),
          ),
  )
    .sort((a, b) => {
      const rank = (p: Person) =>
        w.state.following.has(p.author.pubkey) ? 0 : thread.includes(p.author.pubkey) ? 1 : 2;
      return rank(a) - rank(b) || norm(a.author.name).localeCompare(norm(b.author.name));
    })
    .slice(0, q.authors ? 32 : 6)
    .map((p) => fixed(personRow(w, p, me)));
}

/** The mock's retained directory has the same six-person, all-word policy as core. */
export function searchPeople(w: World, q: Query, me: string): Entry[] {
  const text = q.terms
    ?.filter((t) => t.key === 'text' && !t.not)
    .flatMap((t) => t.values)
    .join(' ');
  const words = fold(q.text ?? text ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return [];
  const muted = new Set(w.state.mutes.flatMap((m) => (m.k === 'person' ? [m.pubkey] : [])));
  const rank = (p: Person): number =>
    p.author.pubkey === me ? 0 : w.state.following.has(p.author.pubkey) ? 1 : 2;
  return PEOPLE.filter((p) => {
    const fields = [
      p.author.name,
      p.handle,
      p.author.nip05 ?? '',
      petname(w, me, p.author.pubkey),
    ].map(fold);
    return (
      !muted.has(p.author.pubkey) && words.every((word) => fields.some((f) => f.includes(word)))
    );
  })
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        order(fold(a.author.name), fold(b.author.name)) ||
        order(a.author.pubkey, b.author.pubkey),
    )
    .slice(0, 6)
    .map((p) => {
      const key = `search-person:${p.author.pubkey}`;
      return { key, row: () => ({ ...personRow(w, p, me), key, weight: [64, 32, 1][rank(p)] }) };
    });
}

/** Explicit fixture labels or the same removable en/ja script heuristic as core. */
export function matchesLanguage(note: MNote, languages: Query['language']): boolean {
  return (
    !languages?.length ||
    languages.some(
      (lang) =>
        note.languages?.includes(lang) ||
        (lang === 'en' && /[a-z]/i.test(note.text)) ||
        (lang === 'ja' && /[\u3040-\u30ff\u3400-\u9fff]/u.test(note.text)),
    )
  );
}

export function searchPrefix(entries: readonly Entry[]): number {
  let count = 0;
  while (count < 6 && entries[count]?.key.startsWith('search-person:')) count++;
  return count;
}
