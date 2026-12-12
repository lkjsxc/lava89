// The notes that rise slowly behind the Welcome tab (owner, 2026-12-12 Post 231358: a welcome page like Misskey's).
// They are real: the newest notes of lkjsxc's Home, the visitor's default timeline (presets.ts), or Global on an engine
// that cannot read someone else's Home. Only plain notes are drawn: no reply out of its thread, no content warning,
// nothing hidden, no other kind of event. One batch is taken once the first rows settle and kept while the tab stays
// in front, so nothing reflows mid-drift. The query is open only while the tab is in front (AGENTS: wants are dropped
// when a view hides). The column is decoration: hidden from assistive tech, with nothing to focus or press; it stops
// while the pointer rests on it (welcome.css), and stands still for a reader who asks for reduced motion.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { NoteRow, Query, Row, Segment } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { LKJSXC } from '../wm/presets.ts';
import { avatar } from './avatars.ts';
import { plainName } from './parts.ts';
import { serves, type ViewEnv } from './registry.ts';

/** Rows asked for, and at most how many are drawn (twice, for a seamless loop). */
const ASK = 40;
const DRAWN = 14;
/** How long rows may keep arriving before the batch is taken. */
const SETTLE_MS = 1200;
/** The drift's pace: pixels per second, slow enough to read a line in passing. */
const PACE = 14;
const LENGTH = 180;

const plain = (list: readonly Segment[]): string =>
  list
    .map((s) =>
      s.k === 'text' || s.k === 'link' || s.k === 'ref'
        ? s.text
        : s.k === 'mention'
          ? `@${s.name}`
          : s.k === 'hashtag'
            ? `#${s.tag}`
            : s.k === 'emoji'
              ? `:${s.code}:`
              : '',
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/** A note fit to pass behind a welcome: plain, whole on its own, and saying something in words. */
const fit = (r: Row): r is NoteRow =>
  r.kind === 'note' &&
  !r.cw &&
  !r.hidden &&
  !r.replyTo &&
  !r.repostedBy &&
  r.eventKind === undefined &&
  !r.article &&
  plain(r.segments).length > 0;

const card = (r: NoteRow): HTMLElement => {
  const text = plain(r.segments);
  return h(
    'div',
    { class: 'wl-note' },
    h(
      'div',
      { class: 'wl-note-head' },
      avatar(r.author, 'av wl-note-av'),
      h('bdi', { class: 'wl-note-name clip' }, plainName(r.author)),
    ),
    h('p', { class: 'wl-note-text' }, text.length > LENGTH ? `${text.slice(0, LENGTH)}…` : text),
  );
};

export function mountDrift(env: ViewEnv): { el: HTMLElement; dispose(): void } {
  const reel = h('div', { class: 'wl-reel' });
  const label = h('div', { class: 'wl-drift-label' });
  const el = h(
    'div',
    { class: 'wl-drift', 'aria-hidden': 'true' },
    label,
    h('div', { class: 'wl-port' }, reel),
  );
  let sub: Subscription | undefined;
  let rows: readonly Row[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let taken = false;
  const take = (): void => {
    timer = undefined;
    const notes = rows.filter(fit).slice(0, DRAWN);
    if (!notes.length) return;
    taken = true;
    sub?.close();
    sub = undefined;
    const half = notes.map(card);
    reel.replaceChildren(...half, ...notes.map(card));
    el.classList.add('on');
    // The reel holds the batch twice and rises by one batch per loop, so its height sets the pace.
    requestAnimationFrame(() => {
      const height = reel.scrollHeight / 2;
      reel.style.setProperty('--drift-s', `${Math.max(30, Math.round(height / PACE))}s`);
    });
  };
  const arrived = (next: readonly Row[]): void => {
    rows = next;
    if (taken) return;
    clearTimeout(timer);
    timer = setTimeout(take, SETTLE_MS);
  };
  const open = (): void => {
    // Which source the engine serves is known once it has said what it speaks.
    if (sub || taken || !env.engine.info.get()) return;
    const theirs = serves(5);
    label.textContent = theirs ? t('welcome.drift', { name: 'lkjsxc' }) : t('welcome.driftGlobal');
    const query: Query = theirs ? { source: 'their-home', pubkey: LKJSXC } : { source: 'global' };
    sub = env.engine.open(query, {
      rows: arrived,
      patch: (ops) => arrived(applyOps(rows, ops)),
    });
    sub.window('top', 0, ASK);
    sub.visible(true);
  };
  const close = (): void => {
    clearTimeout(timer);
    timer = undefined;
    sub?.close();
    sub = undefined;
  };
  // In front: read (or keep the batch already drifting). Behind: drop the want; a later return takes a fresh batch.
  const shown = (on: boolean): void => {
    if (on) return open();
    close();
    taken = false;
    rows = [];
    el.classList.remove('on');
    reel.replaceChildren();
  };
  shown(env.visible.get());
  const off = env.visible.subscribe(shown);
  const offInfo = env.engine.info.subscribe(() => env.visible.get() && open());
  return {
    el,
    dispose(): void {
      off();
      offInfo();
      close();
    },
  };
}
