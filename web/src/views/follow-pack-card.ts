// One follow pack in the Follow packs list: title, author and age, description, the first members' faces and how
// many of them the reader already follows. The card opens the pack's own tab (follow-pack.ts).
import type { FollowPackRow } from '../engine/follow-pack-types.ts';
import { relativeTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { loadImage, mediaSource } from '../shared/media-source.ts';
import { avatar } from './avatars.ts';
import { faceButton, how, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** "12 people · 3 you follow", or "· you follow all" once every member is followed. */
export function packCounts(row: Pick<FollowPackRow, 'members' | 'followed'>): string {
  const people =
    row.members === 1 ? t('fpacks.people.one') : t('fpacks.people', { count: row.members });
  if (!row.followed) return people;
  const followed =
    row.followed >= row.members
      ? t('fpacks.allFollowed')
      : t('fpacks.followed', { count: row.followed });
  return `${people} · ${followed}`;
}

/** A square cover beside the text, or nothing: a pack without a usable picture draws no placeholder. */
export function packCover(url: string | undefined, env: ViewEnv, cls: string): HTMLElement | null {
  if (!url || !mediaSource(url)) return null;
  const img = h('img', {
    class: cls,
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    draggable: false,
  });
  loadImage(img, url, () => img.remove(), undefined, {
    class: 'media',
    slot: 'note-image',
    view: env.instance,
    lane: 'Unknown',
  });
  return img;
}

export const openPack = (env: ViewEnv, row: FollowPackRow, e?: MouseEvent): void =>
  env.open('follow-pack', { address: row.address, title: row.title }, e ? how(e) : undefined);

export function packCard(row: FollowPackRow, env: ViewEnv, now = Date.now()): HTMLElement {
  const title = h(
    'button',
    { class: 'fpack-title', type: 'button', dir: 'auto', title: row.title, 'data-f': 'pack' },
    row.title,
  );
  const faces = h(
    'span',
    { class: 'fpack-faces', 'aria-hidden': 'true' },
    row.sample.map((a) => avatar(a, 'av sm')),
  );
  const card = h(
    'article',
    { class: 'fpack', 'data-key': row.key },
    h(
      'div',
      { class: 'fpack-text' },
      title,
      h(
        'div',
        { class: 'fpack-by' },
        faceButton(row.author, env, 'av xs'),
        nameButton(row.author, env, 'name fpack-author'),
        row.mine ? h('span', { class: 'badge' }, t('fpacks.mine')) : null,
        h('span', { class: 'faint fpack-age' }, relativeTime(row.at, now, getLang())),
      ),
      row.description ? h('p', { class: 'fpack-desc', dir: 'auto' }, row.description) : null,
      h(
        'div',
        { class: 'fpack-foot' },
        faces,
        h('span', { class: 'muted fpack-count' }, packCounts(row)),
      ),
    ),
    packCover(row.image, env, 'fpack-cover'),
  );
  const open = (e: MouseEvent): void => {
    if ((e.target as Element).closest('button:not(.fpack-title)')) return;
    openPack(env, row, e);
  };
  card.addEventListener('click', open);
  card.addEventListener('auxclick', (e) => void (e.button === 1 && open(e)));
  return card;
}
