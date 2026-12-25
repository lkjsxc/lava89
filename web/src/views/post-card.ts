import type {
  ExternalPost,
  ExternalPostContent,
  ExternalPostProvider,
} from '../engine/protocol.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { loadImage } from '../shared/media-source.ts';
import { xText } from '../shared/x-text.ts';
import { retireImage } from './image-retirement.ts';
import { awayRow } from './x-card.ts';

/** Provider names are proper nouns and read as each service writes its own. */
const SITE: Record<ExternalPostProvider, string> = {
  x: 'X',
  bluesky: 'Bluesky',
  mastodon: 'Mastodon',
  youtube: 'YouTube',
  niconico: 'ニコニコ動画',
  vimeo: 'Vimeo',
};
/** A video card leads with its poster (owner Post 346460). */
const VIDEOS: readonly ExternalPostProvider[] = ['youtube', 'niconico', 'vimeo'];
const safe = (url: string | undefined): string | null =>
  url && /^https?:\/\//i.test(url) ? url : null;
/** Preview pictures are same-origin paths from the host (data: in the mock); never another scheme. */
const still = (url: string | undefined): string | null =>
  url && /^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(url) ? url : null;

/** Releases are collected here so one disposer retires every picture of a card. */
type Release = (fn: () => void) => void;

function picture(
  src: string,
  cls: string,
  alt: string,
  own: Release,
  onFail?: () => void,
  poster = false,
): HTMLElement {
  const img = h('img', {
    class: cls,
    'data-animation': poster ? 'skip' : null,
    alt,
    loading: 'lazy',
    fetchpriority: 'low',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  const release = loadImage(
    img,
    src,
    () => {
      img.remove();
      onFail?.();
    },
    undefined,
    {
      class: cls === 'xface' ? 'avatars' : 'media',
      slot: cls === 'xface' ? 'avatar' : 'link-picture',
      lane: 'Unknown',
    },
  );
  own(() => retireImage(img, release));
  return img;
}

function media(c: ExternalPostContent, own: Release, quoted: boolean): HTMLElement | null {
  const shown = c.media.filter((m) => still(m.url)).slice(0, quoted ? 2 : 4);
  if (!shown.length) return null;
  const first = shown[0];
  // A single picture keeps its own shape, between a tall and a wide frame; several share one 16:9 frame.
  const ratio =
    shown.length === 1 && first?.width && first.height
      ? Math.min(2.4, Math.max(0.75, first.width / first.height))
      : 16 / 9;
  return h(
    'div',
    {
      class: `xmedia n${shown.length}${ratio < 1 ? ' tall' : ''}`,
      style: `--r:${ratio.toFixed(3)}`,
    },
    shown.map((m) =>
      h(
        'span',
        { class: 'xcell' },
        picture(
          m.url,
          'xpic',
          m.alt ?? (m.kind === 'video' ? t('post.video') : t('post.image')),
          own,
          undefined,
          m.kind === 'video',
        ),
        m.kind === 'video' ? h('span', { class: 'xplay' }, icon('play')) : null,
      ),
    ),
  );
}

function words(c: ExternalPostContent): HTMLElement | null {
  if (!c.text.length) return null;
  return h(
    'div',
    { class: 'xtext' },
    c.text.map((p) => {
      const url = p.kind === 'text' ? null : safe(p.url);
      return url
        ? h(
            'a',
            { class: 'xlink', href: url, target: '_blank', rel: 'noopener noreferrer' },
            p.text,
          )
        : p.text;
    }),
  );
}

function who(c: ExternalPostContent, own: Release, withFace: boolean): HTMLElement {
  const a = c.author;
  const name = a?.name || (a?.handle ? `@${a.handle}` : '');
  const face = withFace ? still(a?.avatarUrl) : null;
  const body = [
    face ? picture(face, 'xface', '', own) : null,
    h(
      'span',
      { class: 'xnames' },
      name ? h('b', { class: 'xname' }, name) : null,
      a?.name && a.handle ? h('span', { class: 'xhandle' }, `@${a.handle}`) : null,
    ),
  ];
  const href = safe(a?.url);
  return href
    ? h('a', { class: 'xwho', href, target: '_blank', rel: 'noopener noreferrer' }, body)
    : h('span', { class: 'xwho' }, body);
}

function quote(q: ExternalPostContent, own: Release): HTMLElement {
  const href = safe(q.url);
  return h(
    'div',
    { class: 'xquote' },
    who(q, own, false),
    words(q),
    media(q, own, true),
    // The link stretches over the quote, under its own links; it names the quoted post for assistive tech.
    href
      ? h('a', {
          class: 'xhit',
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': t('post.quoted'),
        })
      : null,
  );
}

/** A post-shaped card. The source link stretches over the card; links inside it sit above that. */
export function postCard(
  post: ExternalPost,
  source: string,
  own: Release,
  xPosts = true,
): HTMLElement {
  const site = SITE[post.provider];
  const src = safe(post.url) ?? source;
  const state = post.state;
  const given = state === 'ready' || state === 'partial' ? post.content : undefined;
  const said = given && post.provider === 'x' ? xText(given.text) : undefined;
  const content = given && said ? { ...given, text: said.text } : given;
  const by = content?.author?.name || content?.author?.handle || '';
  const sourceLink = h(
    'a',
    {
      class: 'xsrc',
      href: src,
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-label': by ? t('post.open', { site, name: by }) : t('post.openPlain', { site }),
    },
    h('span', { class: 'xsite' }, site),
    icon('external'),
  );
  const at = content?.createdAt ? content.createdAt * 1000 : undefined;
  const foot = h(
    'div',
    { class: 'xfoot' },
    at
      ? h(
          'time',
          { class: 'xtime', title: fullTime(at), datetime: new Date(at).toISOString() },
          `${dayOf(at)} ${clockOf(at)}`,
        )
      : null,
    sourceLink,
  );
  const video = VIDEOS.includes(post.provider);
  const card = h('div', {
    class: `link-card xpost${video ? ' xvideo' : ''}`,
    'data-provider': post.provider,
    'data-state': state,
  });
  if (state === 'loading') {
    card.setAttribute('aria-busy', 'true');
    if (video) {
      card.append(h('span', { class: 'xposter' }), h('span', { class: 'xbar mid' }), foot);
      return card;
    }
    card.append(
      h(
        'div',
        { class: 'xhead' },
        h('span', { class: 'xface blank' }),
        h('span', { class: 'xbar short' }),
      ),
      h('span', { class: 'xbar' }),
      h('span', { class: 'xbar mid' }),
      foot,
    );
    return card;
  }
  if (!content) {
    card.append(
      h(
        'div',
        { class: 'xgone' },
        t(
          state === 'restricted'
            ? 'post.restricted'
            : video
              ? 'post.videoUnavailable'
              : 'post.unavailable',
        ),
      ),
      foot,
    );
    return card;
  }
  // A video is its picture first: title under it, then the channel beside the source mark.
  if (video) {
    if (content.author) foot.prepend(who(content, own, false));
    card.append(...[media(content, own, false), words(content), foot].filter((x) => x !== null));
    return card;
  }
  const pictures = media(content, own, false);
  const reply = safe(state === 'ready' ? post.replyToUrl : undefined);
  card.append(
    ...[
      who(content, own, true),
      reply
        ? h(
            'a',
            { class: 'xreply', href: reply, target: '_blank', rel: 'noopener noreferrer' },
            t('post.reply'),
          )
        : null,
      words(content),
      pictures ?? (said?.attached ? awayRow(card, src, site, own, xPosts) : null),
      state === 'ready' && post.quote ? quote(post.quote, own) : null,
      foot,
    ].filter((x) => x !== null),
  );
  return card;
}
