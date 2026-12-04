// Who reacted, on demand. A note's reaction row starts with a small disclosure control. Collapsed it costs nothing:
// no watch, only the cached counts the row already has. Opening it watches the reactors once with a finite refresh
// (fetch:true); More pages the already retained list (fetch:false). Closing, or scrolling the note away, releases
// every watch of this note; a settled answer releases itself (the client closes a request that is no longer pending).
import type { ReactorRow } from '../engine/activity-types.ts';
import type { NoteRow } from '../engine/protocol.ts';
import { fullTime } from '../shared/format.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actControls } from './act-controls.ts';
import { emojiImg, faceButton, nameButton, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { momentTime } from './their-home.ts';

const PAGE = 40;
export type Ends = { readonly first: HTMLElement; readonly last: HTMLElement };

/** Pages are kept by offset and merged newest first, one group per reaction (a custom emoji includes its picture). */
export function mergeGroups(pages: ReadonlyMap<number, readonly ReactorRow[]>): ReactorRow[] {
  const groups = new Map<string, ReactorRow>();
  for (const offset of [...pages.keys()].sort((a, b) => a - b))
    for (const row of pages.get(offset) ?? []) {
      const old = groups.get(row.key);
      groups.set(row.key, { ...row, actors: [...(old?.actors ?? []), ...row.actors] });
    }
  return [...groups.values()];
}
function groupView(group: ReactorRow, env: ViewEnv, refresh: (id: string) => void): HTMLElement {
  const { emoji } = group;
  return h(
    'div',
    { class: 'rgroup' },
    h(
      'div',
      { class: 'rgmark' },
      emoji.url && emoji.emoji.startsWith(':')
        ? emojiImg(emoji.emoji, emoji.url, true, emoji)
        : unicodeEmoji(reactionLabel(emoji.emoji), true),
    ),
    h(
      'div',
      { class: 'ractors' },
      group.actors.map((a) => {
        const moment = { actor: a.author, at: a.at };
        return h(
          'span',
          { class: 'ractor', title: fullTime(a.at) },
          faceButton(a.author, env, 'av xs'),
          nameButton(a.author, env, 'name quiet'),
          a.count > 1 ? h('span', { class: 'faint' }, `×${a.count}`) : null,
          // The full time is a tooltip a finger cannot read; the short one is in view.
          momentTime(moment, env, { className: 'ractor-at faint' }),
          actControls(a.act, env, { refresh, moment }),
        );
      }),
    ),
  );
}

export function createReactors(row: NoteRow, env: ViewEnv): Ends | null {
  const activity = env.engine.activity;
  // An engine without the activity channel cannot answer a reactor request, so it has nothing to open.
  if (!activity) return null;
  const pages = new Map<number, readonly ReactorRow[]>();
  const releases = new Set<() => void>();
  let open = false;
  let pending = false;
  let next: number | null = null;
  let tail = 0;
  let observer: IntersectionObserver | undefined;
  const panel = h('div', { class: 'rpanel', id: `rp-${row.id.slice(0, 12)}`, hidden: true });
  const toggle = h(
    'button',
    { class: 'reactors-toggle', 'aria-expanded': false, 'aria-controls': panel.id },
    icon('unfold'),
  );
  const releaseAll = (): void => {
    for (const release of [...releases]) release();
    releases.clear();
    pending = false;
  };
  const draw = (): void => {
    const groups = mergeGroups(pages);
    replaceChildren(panel, [
      groups.map((g) => groupView(g, env, refresh)),
      pending ? h('div', { class: 'rnote muted' }, t('reactors.loading')) : null,
      !pending && !groups.length ? h('div', { class: 'rnote muted' }, t('reactors.none')) : null,
      !pending && next !== null
        ? h(
            'button',
            { class: 'btn rmore', onclick: (e) => (e.stopPropagation(), load(next ?? 0, false)) },
            t('reactors.more'),
          )
        : null,
    ]);
  };
  const load = (offset: number, fetch: boolean, paintPending = true): void => {
    const me = env.engine.me();
    let release: (() => void) | undefined;
    let settled = false;
    const query = { kind: 'reactors', id: row.id, offset, limit: PAGE, fetch } as const;
    release = activity.watch({ ...query, ...(me ? { account: me } : {}) }, (out) => {
      if (!open) return;
      pages.set(
        offset,
        out.rows.filter((r): r is ReactorRow => r.kind === 'reactors'),
      );
      if (offset >= tail) [tail, next] = [offset, out.next];
      if (!out.pending) {
        settled = true;
        if (release) releases.delete(release);
      }
      pending = releases.size > 0;
      draw();
    });
    if (!settled) releases.add(release);
    pending = releases.size > 0;
    if (paintPending) draw();
  };
  const refresh = (id: string): void => {
    if (!open) return;
    for (const [offset, groups] of pages)
      if (groups.some((g) => g.actors.some((actor) => actor.act?.id === id)))
        load(offset, false, false);
  };
  const show = (on: boolean): void => {
    open = on;
    toggle.setAttribute('aria-expanded', String(on));
    toggle.title = t(on ? 'reactors.hide' : 'reactors.show');
    toggle.setAttribute('aria-label', toggle.title);
    toggle.classList.toggle('on', on);
    panel.hidden = !on;
    observer?.disconnect();
    observer = undefined;
    if (!on) {
      releaseAll();
      pages.clear();
      [next, tail] = [null, 0];
      return;
    }
    load(0, true);
    // Scrolled away: stop waiting. Back in view with nothing drawn, ask again from the cache alone.
    if (typeof IntersectionObserver === 'undefined') return;
    observer = new IntersectionObserver((entries) => {
      const seen = entries.at(-1)?.isIntersecting;
      if (seen === false) releaseAll();
      else if (seen && open && !releases.size && !pages.size) load(0, false);
    });
    observer.observe(toggle);
  };
  toggle.title = t('reactors.show');
  toggle.setAttribute('aria-label', toggle.title);
  toggle.onclick = (e) => (e.stopPropagation(), show(!open));
  return { first: toggle, last: panel };
}
