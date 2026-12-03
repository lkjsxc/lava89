import { expect, it } from 'vitest';
import { externalPostFixtures } from '../src/engine/mock/fixtures-external-posts.ts';
import { postCard } from '../src/views/post-card.ts';

it('draws a same-origin host poster and omits an unsafe media URL', () => {
  const post = externalPostFixtures.ready;
  const releases: (() => void)[] = [];
  const poster = '/preview/media?path=%2Fmedia%2Fposter.jpg';
  const card = postCard(
    {
      ...post,
      content: {
        ...post.content,
        media: [
          { kind: 'video', url: poster, width: 640, height: 360 },
          { kind: 'image', url: 'javascript:void(0)' },
        ],
      },
    },
    post.url,
    (release) => releases.push(release),
  );
  try {
    const pictures = card.querySelectorAll<HTMLImageElement>('img.xpic');
    expect(pictures).toHaveLength(1);
    expect(new URL(pictures[0]?.src ?? '').pathname).toBe('/preview/media');
    expect(card.querySelector('.xplay')).not.toBeNull();
  } finally {
    for (const release of releases) release();
  }
});
