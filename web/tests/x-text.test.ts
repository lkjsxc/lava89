// What X's public text source says, as a card draws it.
import { expect, it } from 'vitest';
import { externalPostFixtures } from '../src/engine/mock/fixtures-external-posts.ts';
import { xText } from '../src/shared/x-text.ts';
import { postCard } from '../src/views/post-card.ts';

const text = (s: string) => [{ kind: 'text', text: s }] as const;

it('takes the address of an attached picture out of the words', () => {
  expect(xText(text('雪だ〜 pic.twitter.com/QPmXh4FZYZ'))).toEqual({
    text: text('雪だ〜'),
    attached: true,
  });
  expect(xText(text('めっちゃ好きwpic.twitter.com/EsJJH2pKkT')).text).toEqual(
    text('めっちゃ好きw'),
  );
  expect(xText(text('pic.twitter.com/zb1WyBmJhx'))).toEqual({ text: [], attached: true });
  expect(xText(text('Only words.'))).toEqual({ text: text('Only words.'), attached: false });
});

it('makes a short address a link and keeps the words around it', () => {
  expect(xText(text('続いています。https://t.co/0bVDbEsJYi#nhk_video')).text).toEqual([
    { kind: 'text', text: '続いています。' },
    { kind: 'link', text: 't.co/0bVDbEsJYi', url: 'https://t.co/0bVDbEsJYi' },
    { kind: 'text', text: '#nhk_video' },
  ]);
});

it('says on the card that a picture or video is on X, only when none is drawn', () => {
  const draw = (post: typeof externalPostFixtures.partial | typeof externalPostFixtures.ready) =>
    postCard(
      { ...post, content: { ...post.content, text: [...text('雪だ〜 pic.twitter.com/QPmXh4')] } },
      post.url,
      (release) => release(),
    );
  const partial = draw(externalPostFixtures.partial);
  expect(partial.querySelector('.xtext')?.textContent).toBe('雪だ〜');
  expect(partial.querySelector('.xaway')).not.toBeNull();
  expect(draw(externalPostFixtures.ready).querySelector('.xaway')).toBeNull();
});
