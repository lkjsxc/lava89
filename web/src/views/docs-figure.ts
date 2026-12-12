// A picture in Documentation (shared/guide-figures.ts): one per theme, the one that fits the app's theme shown
// (pages.css, .dfig-light and .dfig-dark, which follow the same rule as the colours). The loop plays by itself and can
// be paused; a reader who asks for reduced motion gets the still and no button, since nothing moves.
import { FIGURES, figureSrc } from '../shared/guide-figures.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';

const THEMES = ['light', 'dark'] as const;

export function docsFigure(id: string): HTMLElement | undefined {
  const f = FIGURES[id];
  if (!f) return undefined;
  const lang = getLang();
  const imgs = THEMES.map((theme) =>
    h('img', {
      src: figureSrc(id, lang, theme),
      alt: t(f.alt),
      width: f.width,
      height: f.height,
      loading: 'lazy',
      decoding: 'async',
    }),
  );
  let playing = true;
  const toggle = h(
    'button',
    {
      class: 'dfig-play',
      type: 'button',
      onclick: () => {
        playing = !playing;
        imgs.forEach((img, i) => {
          img.src = figureSrc(id, lang, THEMES[i] ?? 'light', !playing);
        });
        toggle.textContent = t(playing ? 'docs.fig.pause' : 'docs.fig.play');
      },
    },
    t('docs.fig.pause'),
  );
  return h(
    'figure',
    { class: 'dfig' },
    THEMES.map((theme, i) =>
      h(
        'picture',
        { class: `dfig-${theme}` },
        h('source', {
          media: '(prefers-reduced-motion: reduce)',
          srcset: figureSrc(id, lang, theme, true),
        }),
        imgs[i] ?? null,
      ),
    ),
    h('figcaption', null, h('span', null, t(f.caption)), toggle),
  );
}
