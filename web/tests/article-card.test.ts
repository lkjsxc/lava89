// An article's card in a list: its lede never repeats the title above it.
import { expect, it } from 'vitest';
import type { Article } from '../src/engine/protocol.ts';
import { articleCard } from '../src/views/article-face.ts';
import { vaultEnv } from './vault-ui-fixture.ts';

const para = (text: string) => ({ k: 'paragraph', inline: [{ k: 'text', text }] });
const article = (title: string, body: string, summary?: string) =>
  ({
    identifier: 'a',
    title,
    summary,
    topics: [],
    chars: body.length,
    blocks: [para(body)],
  }) as unknown as Article;

it('shows the opening words unless they only repeat the title', () => {
  const { env } = vaultEnv({ signer: 'local' });
  const lede = (a: Article) => articleCard(a, env, () => {}).querySelector('.asum')?.textContent;
  expect(lede(article('A small workshop', 'A small workshop'))).toBeUndefined();
  expect(lede(article('A small workshop', 'Sawdust and light.'))).toBe('Sawdust and light.');
  expect(lede(article('Coast', 'Coast', 'Notes from the coast'))).toBe('Notes from the coast');
});
