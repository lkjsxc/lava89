// Pictures in the guide's prose. A block that is exactly `[[figure:<id>]]` stands for the picture `<id>`, in both
// languages (tests/guide-figures.test.ts holds that every marker names a figure here and that both languages place
// the same ones). The files are made from the real interface by `pnpm guide-media` and served under /guide/: a
// looping WebP per language and theme, and a still of its key moment for readers who ask for reduced motion.
import type { Key } from './i18n.ts';

export type Figure = {
  /** One line under the picture. */
  readonly caption: Key;
  /** What the picture shows, for a reader who cannot see it. */
  readonly alt: Key;
  readonly width: number;
  readonly height: number;
};

export const FIGURES: Readonly<Record<string, Figure>> = {
  'tiles-split': {
    caption: 'docs.fig.tilesSplit',
    alt: 'docs.fig.tilesSplit.alt',
    width: 880,
    height: 500,
  },
};

const MARKER = /^\[\[figure:([a-z0-9-]+)\]\]$/;
/** The figure a prose block stands for, if it is a marker. */
export const figureOf = (block: string): string | undefined => MARKER.exec(block.trim())?.[1];

/** Where a figure's file is: by language, theme and whether it moves. */
export const figureSrc = (
  id: string,
  lang: string,
  theme: 'light' | 'dark',
  still = false,
): string => `/guide/${id}-${lang === 'ja' ? 'ja' : 'en'}-${theme}${still ? '-still' : ''}.webp`;
