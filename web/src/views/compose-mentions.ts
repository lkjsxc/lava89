// @mentions in a composer: a bare @ offers the people the reader follows and the thread's people, a name, NIP-05
// address or npub narrows or finds one, the keyboard or a tap chooses, and chips under the field name who the note
// will mention. Every composer (Post, the field under a thread's focus, Quote, a channel) mounts this one picker.
import type { Author, Mention, Query, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { addressRows } from './compose-mention-address-row.ts';
import {
  chip,
  lookupOption,
  option,
  placeMenu,
  type Quiet,
  quietLine,
} from './compose-mention-menu.ts';
import { createPastedMentions } from './compose-mention-pasted.ts';
import { adjustMentions } from './compose-mention-range.ts';
import { createMentionRequest } from './compose-mention-request.ts';
import { plainName, saidName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { keyEnd } from './tell-apart.ts';

type State = { mentions?: Mention[]; replyTo?: string; quote?: string };
const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PERSON_REF = /^(?:nostr:)?(?:npub1|nprofile1)[a-z0-9]{20,}$/i;
const fold = (s: string): string => s.normalize('NFKC').toLowerCase();
export function createMentions(
  area: HTMLTextAreaElement,
  env: ViewEnv,
  state: State,
  save: () => void,
) {
  const el = h('div', { class: 'cinput' }, area);
  const menu = h('div', { class: 'mention-menu', role: 'listbox', hidden: true });
  const preview = h('div', { class: 'mention-preview', 'aria-label': t('mention.chips') });
  el.append(menu);
  let previous = area.value;
  let composing = false;
  let closed = '';
  let request = '';
  let at = 0;
  let start = 0;
  let end = 0;
  let needle = '';
  let candidates: Author[] = [];
  let answered = false;
  let looking = false;
  let failed = false;
  let resolved = false;
  const pending = createMentionRequest(env.engine);
  const faces = new Map<string, Author>(); // bound: 32 chosen people, for their chips
  const pasted = createPastedMentions(area, env, () => drawPreview());
  const lookup = (): boolean =>
    answered && !candidates.length && !looking && !failed && !resolved && ADDRESS.test(needle);
  const choices = (): number => candidates.length + Number(lookup());
  const hide = (): void => {
    menu.hidden = true;
    pending.close();
    request = '';
    candidates = [];
    answered = looking = failed = resolved = false;
  };
  const take = (author: Author): void => {
    const said = `@${saidName(author)}`;
    // Two people under one label could not be told apart when one of them is deleted: the wrong one would be notified.
    const taken = state.mentions?.some((m) => m.label === said && m.pubkey !== author.pubkey);
    const label = taken ? `${said} (${keyEnd(author)})` : said;
    area.setRangeText(`${label} `, start, end, 'end');
    adjust();
    (state.mentions ??= []).push({
      start,
      end: start + label.length,
      label,
      pubkey: author.pubkey,
    });
    if (faces.size >= 32) faces.delete(faces.keys().next().value ?? '');
    faces.set(author.pubkey, author);
    previous = area.value;
    closed = area.value;
    hide();
    save();
    drawPreview();
    area.dispatchEvent(new Event('input'));
    area.focus({ preventScroll: true });
  };
  const rows = (values: readonly Row[]): void => {
    const chosen = candidates[at]?.pubkey;
    candidates = values
      .filter((r) => r.kind === 'person')
      .map((r) => r.author)
      .slice(0, 6);
    if (candidates.length || !looking) {
      answered = true;
      looking = failed = false;
      pending.settled();
    }
    // An answer can put people in another order: Enter still takes the one that was marked.
    const again = at > 0 ? candidates.findIndex((a) => a.pubkey === chosen) : -1;
    at = again > 0 ? again : Math.min(at, Math.max(0, choices() - 1));
    draw();
  };
  const fail = (): void => {
    answered = failed = true;
    looking = false;
    draw();
  };
  const ask = (query: Query): void =>
    pending.ask(
      query,
      {
        rows,
        state(s) {
          if (s.phase === 'failed' && (!answered || looking)) {
            pending.settled();
            fail();
          } else if (looking && (s.phase === 'done' || s.phase === 'live')) {
            answered = true;
            looking = false;
            pending.settled();
            draw();
          }
        },
      },
      fail,
    );
  const resolve = (): void => {
    resolved = looking = true;
    draw();
    ask({ source: 'people', ref: needle });
  };
  const quiet = (): Quiet | undefined =>
    looking
      ? 'looking'
      : !answered
        ? 'loading'
        : candidates.length
          ? undefined
          : failed
            ? 'failed'
            : !needle
              ? 'hint'
              : lookup()
                ? undefined
                : 'none';
  const draw = (): void => {
    const why = quiet();
    menu.replaceChildren(
      ...candidates.map((author, i) => option(author, i === at, () => take(author))),
      ...(answered && lookup() ? [lookupOption(needle, at === candidates.length, resolve)] : []),
      ...(why ? [quietLine(why, needle)] : []),
    );
    menu.hidden = composing || !menu.childElementCount;
    if (!menu.hidden) placeMenu(menu, area, el);
  };
  // Explicit picker chips and independent pasted-address opt-ins.
  const drawPreview = (): void => {
    const people = new Map<string, HTMLElement>();
    for (const m of state.mentions ?? [])
      if (m.label.startsWith('@') && !people.has(m.pubkey))
        people.set(m.pubkey, chip(m.label, faces.get(m.pubkey)));
    preview.replaceChildren(
      ...people.values(),
      ...addressRows(area.value, pasted.items, state, () => {
        save();
        drawPreview();
      }),
    );
  };
  const suggest = (): void => {
    if (
      !env.visible.get() ||
      composing ||
      (env.engine.info?.get()?.version ?? 0) < 5 ||
      area.value === closed
    )
      return hide();
    const before = area.value.slice(0, area.selectionStart);
    const found = /(?:^|[\s(])@([^\s@]*(?:@[^\s@]*)?)$/u.exec(before);
    const typed = found?.[1] ?? '';
    if (!found || (typed && !/^[\p{L}\p{N}]/u.test(typed))) return hide();
    end = area.selectionStart;
    start = end - typed.length - 1;
    const key = `${start}:${typed}`;
    if (key === request) return;
    // Until the new answer arrives the menu keeps the choices that still fit what is typed, so it does not blink and a
    // quick Enter cannot take someone the name has already ruled out.
    const fits = fold(typed);
    candidates = PERSON_REF.test(typed)
      ? []
      : candidates.filter((a) => [plainName(a), a.nip05 ?? ''].some((v) => fold(v).includes(fits)));
    at = 0;
    request = key;
    needle = typed;
    answered = looking = failed = resolved = false;
    draw();
    ask(
      PERSON_REF.test(typed)
        ? { source: 'people', ref: typed }
        : {
            source: 'people',
            text: typed,
            account: env.engine.me() || undefined,
            id: state.replyTo ?? state.quote,
          },
    );
  };
  const adjust = (): void => {
    state.mentions = adjustMentions(
      state.mentions ?? [],
      previous,
      area.value,
      area.selectionStart,
    );
    previous = area.value;
  };
  const input = (): void => {
    closed = '';
    adjust();
    save();
    pasted.scan();
    suggest();
  };
  const key = (e: KeyboardEvent): void => {
    if (composing || e.isComposing || e.keyCode === 229 || menu.hidden || e.ctrlKey || e.metaKey)
      return;
    const count = choices();
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closed = area.value;
      hide();
    } else if (!count) return;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : -1) + count) % count;
      draw();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const who = candidates[at];
      if (who) take(who);
      else resolve();
    }
  };
  const outside = (e: Event): void => {
    if (!el.contains(e.target as Node)) {
      closed = area.value;
      hide();
    }
  };
  const begin = (): void => {
    composing = true;
    hide();
  };
  const finish = (): void => {
    composing = false;
    input();
  };
  area.addEventListener('input', input);
  area.addEventListener('keydown', key);
  area.addEventListener('click', suggest);
  area.addEventListener('compositionstart', begin);
  area.addEventListener('compositionend', finish);
  document.addEventListener('pointerdown', outside);
  const offVisible = env.visible.subscribe((on) => {
    if (on) {
      pasted.scan();
      suggest();
    } else {
      hide();
      pasted.release();
    }
  });
  pasted.scan();
  return {
    el,
    preview,
    reset() {
      previous = area.value;
      closed = '';
      hide();
      pasted.scan();
    },
    dispose() {
      hide();
      offVisible();
      pasted.release();
      document.removeEventListener('pointerdown', outside);
    },
  };
}
