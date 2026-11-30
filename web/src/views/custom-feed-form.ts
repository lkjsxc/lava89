import type { CustomFeed } from '../engine/protocol.ts';
import { type Key, t } from '../shared/i18n.ts';

export type People = 'everyone' | 'follows' | 'self' | 'chosen' | 'list';
export type Has = 'image' | 'video' | 'link';
export type Form = {
  people: People;
  authors: string[];
  list: string;
  kinds: number[];
  topics: string[];
  words: string;
  relays: string[];
};

export const PEOPLE: Readonly<Record<People, Key>> = {
  everyone: 'custom.everyone',
  follows: 'custom.follows',
  self: 'custom.self',
  chosen: 'custom.chosen',
  list: 'custom.list',
};
export const KINDS = [
  [1, 'custom.notes'],
  [6, 'custom.reposts'],
  [30023, 'custom.articles'],
  [20, 'custom.pictures'],
] as const;
export const defaultForm = (): Form => ({
  people: 'everyone',
  authors: [],
  list: '',
  kinds: [1, 6],
  topics: [],
  words: '',
  relays: [],
});

export function fromForm(form: Form): CustomFeed {
  const people: CustomFeed =
    form.people === 'everyone'
      ? ['global']
      : form.people === 'chosen'
        ? ['author', ...form.authors]
        : form.people === 'list'
          ? ['list', ...(form.list ? [{ addresses: [form.list] }] : [])]
          : ['scope', form.people];
  return [
    'intersection',
    people,
    ['kind', ...form.kinds],
    ...(form.topics.length ? [['tag', '#t', ...form.topics]] : []),
    ...(form.words.trim() ? [['search', form.words.trim()]] : []),
    ...(form.relays.length ? [['relay', ...form.relays]] : []),
  ];
}

const strings = (xs: unknown[]): xs is string[] => xs.every((value) => typeof value === 'string');

export function toForm(feed: CustomFeed): Form | undefined {
  const form = defaultForm();
  const leaves = feed[0] === 'intersection' ? feed.slice(1) : [feed];
  const seen = new Set<string>();
  let foundKinds = false;
  for (const leaf of leaves) {
    if (!isFeed(leaf)) return;
    const [type, ...args] = leaf;
    const kind = ['global', 'author', 'scope', 'list'].includes(type) ? 'people' : type;
    if (seen.has(kind)) return;
    seen.add(kind);
    if (type === 'global' && args.length === 0) form.people = 'everyone';
    else if (type === 'scope' && args.length === 1 && (args[0] === 'follows' || args[0] === 'self'))
      form.people = args[0];
    else if (type === 'author' && strings(args)) {
      form.people = 'chosen';
      form.authors = args;
    } else if (type === 'list' && args.length <= 1) {
      form.people = 'list';
      if (args.length === 0) continue;
      const list = args[0];
      if (
        !list ||
        typeof list !== 'object' ||
        Array.isArray(list) ||
        Object.keys(list).length !== 1 ||
        !('addresses' in list) ||
        !Array.isArray(list.addresses) ||
        list.addresses.length !== 1 ||
        typeof list.addresses[0] !== 'string'
      )
        return;
      form.list = list.addresses[0];
    } else if (
      type === 'kind' &&
      args.every((value): value is number => KINDS.some(([k]) => value === k))
    ) {
      form.kinds = args;
      foundKinds = true;
    } else if (type === 'tag' && args[0] === '#t' && strings(args) && args.length >= 2) {
      form.topics = args.slice(1);
    } else if (
      type === 'search' &&
      args.length === 1 &&
      typeof args[0] === 'string' &&
      args[0].trim()
    ) {
      form.words = args[0];
    } else if (type === 'relay' && args.length > 0 && strings(args)) {
      form.relays = args;
    } else return;
  }
  return foundKinds ? form : undefined;
}

export const isFeed = (value: unknown): value is CustomFeed =>
  Array.isArray(value) && typeof value[0] === 'string';

export function describeFeed(feed: CustomFeed): string {
  const form = toForm(feed);
  if (!form) return t('custom.jsonDefined');
  return [
    t(PEOPLE[form.people]),
    ...form.topics.map((topic) => `#${topic}`),
    ...KINDS.flatMap(([kind, key]) => (form.kinds.includes(kind) ? [t(key)] : [])),
  ].join(' · ');
}
