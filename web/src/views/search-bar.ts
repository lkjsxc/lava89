// The search tab's head: one query line, a chip for each condition in it, one quiet notice, and the panel.
// The line is the only state. Chips and panel are drawn from it and write back into it.
import type { SubState } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { pressed, typing as typingIn } from '../shared/keys.ts';
import { fromOldFilter, parseSearch, type Term } from '../shared/search-query.ts';
import { type MenuItem, openMenu } from '../wm/menus.ts';
import { avatar } from './avatars.ts';
import type { BarState } from './feed-bar.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { createSearchPanel } from './search-panel.ts';
import { chipWords, editPiece, either, noticeOf, type People } from './search-words.ts';

const FACES = 3;
/** What the line asks for, whatever its spacing: the feed is asked again only when this changes. */
const meaning = (line: string): string =>
  JSON.stringify(parseSearch(line).terms.map(({ key, values, not }) => [key, values, not]));

export function mountSearchBar(o: {
  el: HTMLElement;
  slot: HTMLElement;
  state: BarState;
  env: ViewEnv;
  save(): void;
  reopen(): void;
}): (() => void) & { status(s: SubState): void } {
  const { el, slot, state, env } = o;
  // Tabs and links from before the query line kept people, dates and switches beside it: they move into it once.
  const old = state.filter;
  const typed = state.text ?? '';
  state.text = fromOldFilter(typed, old ?? {});
  // The chips now say what the old controls showed, so a tab that had any opens without the panel.
  state.filter = old?.open && state.text === typed ? { open: true } : undefined;
  if (old) o.save();
  let applied = meaning(state.text);
  let people: People = [];
  let typing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const field = h('input', {
    type: 'search',
    value: state.text,
    placeholder: t('search.placeholder'),
    'aria-label': t('filter.search'),
    autocapitalize: 'off',
    autocomplete: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
  });
  const toggle = h('button', { type: 'button', class: 'stoggle' }, t('filter.title'));
  const chips = h('div', { class: 'schips' });
  const notice = h('div', { class: 'snotice muted', role: 'status' });
  const line = (): string => state.text ?? '';

  const apply = (): void => {
    clearTimeout(timer);
    const next = meaning(line());
    if (next === applied) return;
    applied = next;
    o.reopen();
  };
  /** A press on a chip, a choice or a notice: the line changes and is searched at once. */
  const change = (next: string): void => {
    typing = false;
    state.text = field.value = next;
    o.save();
    paint();
    apply();
  };
  const panel = createSearchPanel({
    line,
    change,
    signedIn: () => !!env.engine.me(),
    help: () => env.open('docs', { page: 'search' }, { from: el }),
  });

  /** After a chip changed its piece the keyboard stays in the row, or goes to the panel's button; never into the
   * field, which would raise a phone's keyboard. */
  const chipChange = (at: number, next: string): void => {
    change(next);
    const all = chips.querySelectorAll<HTMLElement>('button');
    (all[Math.min(at, all.length - 1)] ?? toggle).focus({ preventScroll: true });
  };
  const chip = (body: (Node | string)[], cls: string, items: () => MenuItem[]): HTMLElement => {
    const button = h(
      'button',
      { type: 'button', class: `chip schip ${cls}`, 'aria-haspopup': 'menu' },
      body,
    );
    button.addEventListener('click', () => openMenu(env.layer, button, items()));
    return button;
  };
  const index = (at: readonly [number, number]): number =>
    [...chips.children].findIndex((x) => (x as HTMLElement).dataset.at === String(at[0]));
  const removal = (at: readonly [number, number]): MenuItem => ({
    label: t('search.remove'),
    run: () => chipChange(index(at), editPiece(line(), at, 'any')),
  });
  const termChip = (term: Term): HTMLElement | null => {
    const words = chipWords(term);
    if (!words) return null;
    let { values } = words;
    let nobody = false;
    const faces: HTMLElement[] = [];
    if (term.key === 'from' || term.key === 'to') {
      const found = term.values.map((v) => people.find((x) => x.key === term.key && x.value === v));
      nobody = found.every((x) => x?.count === 0);
      values = values.map((said, i) => {
        const who = found[i];
        const one = who?.count === 1 ? who.authors[0] : undefined;
        if (one && said === term.values[i]) return plainName(one);
        const short = /^npub1[0-9a-z]{58}$/i.test(said)
          ? `${said.slice(0, 9)}…${said.slice(-4)}`
          : said;
        return who && who.count > 1 && said === term.values[i]
          ? t('search.several', { name: short, n: who.count })
          : short;
      });
      const authors = found
        .filter((x, i) => x && !/^follows$/i.test(term.values[i] ?? ''))
        .flatMap((x) => x?.authors ?? []);
      faces.push(...authors.slice(0, FACES).map((a) => avatar(a, 'av xs')));
    }
    const [before = '', after = ''] = t(words.key).split('{v}');
    const dated = term.key === 'since' || term.key === 'until';
    const body = [
      before && h('span', { class: 'sword' }, before.trim()),
      ...(faces.length ? [h('span', { class: 'sfaces' }, faces)] : []),
      h('span', { class: 'svalue', dir: 'auto' }, either(values)),
      after && h('span', { class: 'sword' }, after.trim()),
    ].filter((x): x is HTMLElement => !!x);
    const cls = nobody ? 'none' : term.not ? 'out' : '';
    const button = chip(body, cls, () => [
      ...(dated
        ? [{ label: t('search.changeDate'), run: () => show(true) }]
        : [
            term.not
              ? {
                  label: t('search.only'),
                  run: () => chipChange(index(term.at), editPiece(line(), term.at, 'only')),
                }
              : {
                  label: t('search.leaveOut'),
                  run: () => chipChange(index(term.at), editPiece(line(), term.at, 'not')),
                },
          ]),
      removal(term.at),
    ]);
    button.dataset.at = String(term.at[0]);
    return button;
  };
  const paint = (): void => {
    const was = slot.offsetHeight;
    const s = parseSearch(line());
    const caret = typing ? (field.selectionStart ?? line().length) : null;
    const unused = s.problems
      .filter(
        (p) => p.kind === 'bad-value' && !(caret !== null && caret >= p.at[0] && caret <= p.at[1]),
      )
      .map((p) => {
        const piece = h('span', { class: 'svalue', dir: 'auto' }, line().slice(...p.at));
        const note = h('span', { class: 'sword' }, t('search.unused'));
        const button = chip([piece, note], 'none', () => [removal(p.at)]);
        button.dataset.at = String(p.at[0]);
        return button;
      });
    const drawn = [...s.terms.map(termChip), ...unused].filter((x): x is HTMLElement => !!x);
    drawn.sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at));
    chips.replaceChildren(...drawn);
    chips.hidden = !drawn.length;
    const said = noticeOf(line(), s, people, caret);
    const fix = said?.fix;
    // The same words again are not announced again.
    if (notice.dataset.said !== (said?.text ?? '')) {
      notice.dataset.said = said?.text ?? '';
      replaceChildren(
        notice,
        said?.text ?? '',
        fix &&
          h('button', { type: 'button', class: 'lnk', onclick: () => change(fix.line) }, fix.label),
      );
    }
    notice.hidden = !said;
    const open = state.filter?.open === true;
    panel.el.hidden = !open;
    toggle.classList.toggle('on', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) panel.paint(s);
    const now = slot.offsetHeight;
    if (now !== was && el.scrollTop > 0) el.scrollTop += now - was;
  };
  const show = (open: boolean): void => {
    state.filter = open ? { open: true } : undefined;
    o.save();
    paint();
    if (open)
      panel.el.querySelector<HTMLElement>('button:not([hidden])')?.focus({ preventScroll: true });
  };
  toggle.addEventListener('click', () => {
    show(state.filter?.open !== true);
    toggle.focus({ preventScroll: true });
  });
  const done = (): void => {
    if (typing) (typing = false), paint();
    apply();
  };
  field.addEventListener('input', () => {
    typing = true;
    state.text = field.value;
    o.save();
    paint();
    clearTimeout(timer);
    timer = setTimeout(apply, 250);
  });
  field.addEventListener('blur', done);
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) done();
    if (pressed(e, 'filterLeave') && !field.value) {
      e.preventDefault();
      el.focus({ preventScroll: true });
    }
  });
  const key = (e: KeyboardEvent): void => {
    if (!pressed(e, 'filter') || typingIn(e)) return;
    if (!env.visible.get() || !el.closest('.pane.cur')) return;
    e.preventDefault();
    field.focus();
  };
  window.addEventListener('keydown', key);
  el.tabIndex = -1;
  slot.replaceChildren(
    h(
      'div',
      { class: 'fbar searchbar' },
      h('div', { class: 'rbar' }, field, toggle),
      chips,
      notice,
      panel.el,
    ),
  );
  paint();
  if (!line()) field.focus({ preventScroll: true });
  const offWho = env.engine.accounts.subscribe(paint);
  const offVisible = env.visible.subscribe((visible) => {
    if (!visible) panel.close();
  });
  const dispose = (): void => {
    clearTimeout(timer);
    panel.close();
    offWho();
    offVisible();
    window.removeEventListener('keydown', key);
  };
  return Object.assign(dispose, {
    status(s: SubState): void {
      const next = s.searchPeople ?? [];
      if (JSON.stringify(next) === JSON.stringify(people)) return;
      people = next;
      paint();
    },
  });
}
