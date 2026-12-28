// Which part of the Documentation explains a kind of tab: "About this tab" in the tile's menu opens it (owner Post
// 437190). A kind the Documentation has no part for is not listed, and its tabs do not offer the item.
// tests/docs-for.test.ts holds that every part named here exists and which kinds have none.
const PARTS: Readonly<Record<string, readonly string[]>> = {
  'guide-newTab': ['new'],
  'guide-workspace': ['welcome'],
  'guide-timelines': ['home', 'their-home', 'global', 'activity', 'hashtag'],
  'guide-notifications': ['notifications'],
  'guide-threadsProfiles': ['thread', 'profile', 'profile-edit', 'following', 'followers'],
  'guide-find': ['bookmarks', 'my-activity', 'event-json'],
  search: ['search'],
  relays: ['relay'],
  'guide-messages': ['messages', 'message', 'old-messages', 'old-message'],
  'guide-posting': ['compose'],
  'guide-emoji': ['emojis'],
  'guide-zaps': ['zap', 'zaps'],
  'guide-wallet': ['wallet'],
  'guide-accounts': ['account', 'login'],
  'guide-settings': ['settings'],
  'guide-articles': ['articles', 'write'],
  'guide-channels': ['channels', 'channel'],
  'guide-customFeeds': ['custom'],
  'guide-napplets': ['napplet', 'napplets'],
  'guide-stats': ['stats'],
};
const BY_KIND: ReadonlyMap<string, string> = new Map(
  Object.entries(PARTS).flatMap(([page, kinds]) => kinds.map((kind) => [kind, page] as const)),
);

/** The id of the Documentation part about tabs of `kind`, if there is one. */
export const docsFor = (kind: string): string | undefined => BY_KIND.get(kind);
