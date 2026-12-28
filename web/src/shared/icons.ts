// Icons: one family, inline SVG, 24px grid, drawn in the current colour.
import { svg } from './h.ts';

const PATHS = {
  close: ['M6 6l12 12', 'M18 6L6 18'],
  mail: ['M3 5h18v14H3z', 'M3 6l9 7 9-7'],
  search: ['M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15', 'M16 16l5 5'],
  reply: ['M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 20l1.3-5A8.4 8.4 0 1 1 21 11.5z'],
  repost: [
    'M17 2l4 4-4 4',
    'M3 11V9a3 3 0 0 1 3-3h15',
    'M7 22l-4-4 4-4',
    'M21 13v2a3 3 0 0 1-3 3H3',
  ],
  heart: [
    'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z',
  ],
  zap: ['M13 2L3 14h8l-1 8 10-12h-8l1-8z'],
  bookmark: ['M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  image: ['M3 5h18v14H3z', 'M3 16l5-5 4 4 3-3 6 5', 'M8.5 9.5h.01'],
  heading: ['M5 5v14', 'M15 5v14', 'M5 12h10', 'M19 12h3v7h-3'],
  bold: ['M6 4h7a4 4 0 0 1 0 8H6z', 'M6 12h8a4 4 0 0 1 0 8H6z'],
  italic: ['M11 4h8', 'M5 20h8', 'M15 4L9 20'],
  strike: ['M4 12h16', 'M17 6a6 6 0 0 0-5-2c-6 0-7 6-2 7', 'M13 13c6 1 5 7-1 7a7 7 0 0 1-6-3'],
  quote: ['M4 11h5v6H3v-4c0-4 2-6 6-7', 'M15 11h5v6h-6v-4c0-4 2-6 6-7'],
  list: ['M4 6h.01', 'M4 12h.01', 'M4 18h.01', 'M9 6h12', 'M9 12h12', 'M9 18h12'],
  numbered: ['M3 4h2v6', 'M3 10h4', 'M3 15c4-3 6 1 1 4l-1 1h4', 'M11 7h10', 'M11 17h10'],
  task: ['M3 4h6v6H3z', 'M3 14h6v6H3z', 'M4 7l2 2 4-5', 'M13 7h8', 'M13 17h8'],
  code: ['M8 6l-6 6 6 6', 'M16 6l6 6-6 6', 'M14 4l-4 16'],
  table: ['M3 4h18v16H3z', 'M3 10h18', 'M3 15h18', 'M12 4v16'],
  rule: ['M3 12h18'],
  /** Tab marks of the rail (wm/tab-mark.ts). */
  home: ['M3 11l9-8 9 8', 'M5 10v10h14V10'],
  bell: ['M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z', 'M10 21h4'],
  globe: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    'M3 12h18',
    'M12 3c3 3 3 15 0 18',
    'M12 3c-3 3-3 15 0 18',
  ],
  sliders: ['M4 7h10', 'M18 7h2', 'M4 17h2', 'M10 17h10', 'M16 5v4', 'M8 15v4'],
  book: ['M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z', 'M20 4h-7a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h7z'],
  hash: ['M5 9h15', 'M4 15h15', 'M10 4L8 20', 'M16 4l-2 16'],
  /** The global New tab button in the bar. */
  command: ['M4 6l6 6-6 6', 'M12 18h8'],
  plus: ['M12 5v14', 'M5 12h14'],
  pen: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  check: ['M5 12l5 5L20 7'],
  up: ['M12 19V5', 'M5 12l7-7 7 7'],
  left: ['M15 5l-7 7 7 7'],
  right: ['M9 5l7 7-7 7'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  link: [
    'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1',
    'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  ],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
  userPlus: ['M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M3 21a7 7 0 0 1 14 0', 'M19 8v6', 'M16 11h6'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  smile: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    'M8.5 14.5a4.5 4.5 0 0 0 7 0',
    'M9 9.5h.01',
    'M15 9.5h.01',
  ],
  play: ['M8 5l11 7-11 7z'],
  /** The picker's custom emoji tab: two sparkles. */
  sparkle: [
    'M10 4l1.6 4.4L16 10l-4.4 1.6L10 16l-1.6-4.4L4 10l4.4-1.6z',
    'M18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z',
  ],
  /** The Wallet tab: a purse with its clasp. */
  wallet: [
    'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    'M3 7V6a2 2 0 0 1 2-2h11',
    'M16.5 13.5h.01',
  ],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3.5 2'],
  calendar: ['M4 6h16v14H4z', 'M4 10h16', 'M8 4v4', 'M16 4v4'],
  filter: ['M4 5h16l-6 8v5l-4 2v-7z'],
  lock: ['M6 10h12v11H6z', 'M8 10V6a4 4 0 0 1 8 0v4'],
  /** A tile's way back from filling the workspace or from folding to a line (turned for a row in ui.css). */
  unfill: ['M9 4v5H4', 'M20 9h-5V4', 'M15 20v-5h5', 'M4 15h5v5'],
  unfold: ['M8 7l4-4 4 4', 'M8 17l4 4 4-4', 'M5 12h14'],
  /** A content warning. */
  warn: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17h.01'],
  // The picture editor: a quarter turn to the left, and a mirror about the middle.
  turn: ['M3 4v5h5', 'M3.8 9A8.5 8.5 0 1 1 3.5 13'],
  flip: ['M12 3v18', 'M9 7L3 17h6z', 'M15 7l6 10h-6z'],
} as const;
export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGElement {
  const dots = name === 'more';
  return svg(
    'svg',
    {
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': dots ? 3 : 1.75,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      class: `i i-${name}`,
    },
    ...PATHS[name].map((d) => svg('path', { d })),
  );
}
