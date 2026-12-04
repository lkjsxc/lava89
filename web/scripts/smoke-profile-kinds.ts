import type { Locator } from 'playwright-core';

export const profileKindLabels =
  'Posts,Replies,Reposts,Reactions,Media,Articles,Lists,All,Relays,Zaps,Napplets';

export async function readProfileKindLabels(profile: Locator): Promise<string[]> {
  const kinds = profile.locator('.pkinds');
  await kinds.getByRole('tab', { name: 'Napplets', exact: true }).waitFor();
  return kinds.getByRole('tab').allTextContents();
}
