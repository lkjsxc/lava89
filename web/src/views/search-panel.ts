// The search panel: every choice reads its state from the line and writes its own piece back into it.
import { type PeriodEdge, parseDateInput } from '../shared/date-input.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { parseSearch, type Search, setTerm, type Key as TermKey } from '../shared/search-query.ts';
import { createPeriodField } from './period-field.ts';
import { chipWords, editPiece, stateOf, valueWords } from './search-words.ts';

const NEXT = { any: 'only', only: 'not', not: 'any' } as const;
const RECENT = ['24h', '7d', '30d'];
type Edge = 'since' | 'until';

const edgeOf = (s: Search, key: Edge): string | undefined =>
  s.terms.find((x) => x.key === key && !x.not)?.values[0];
/** Puts one date edge in the line, replacing the one it had. */
export function setEdge(line: string, key: Edge, value: string | undefined): string {
  const old = parseSearch(line).terms.filter((x) => x.key === key && !x.not);
  for (const term of old.reverse()) line = editPiece(line, term.at, 'any');
  return value ? setTerm(line, key, value, 'only') : line;
}
const asEdge = (value: string | undefined, side: 'start' | 'end'): PeriodEdge | undefined =>
  value?.startsWith('@') ? Number(value.slice(1)) : value && parseDateInput(value, side);

export function createSearchPanel(o: {
  line(): string;
  change(line: string): void;
  signedIn(): boolean;
  help(): void;
}) {
  const painters: ((s: Search) => void)[] = [];
  const row = (label: Key, ...body: HTMLElement[]): HTMLElement =>
    h(
      'div',
      { class: 'prow', role: 'group', 'aria-label': t(label) },
      h('span', { class: 'muted' }, t(label)),
      h('div', { class: 'schoices' }, body),
    );
  const choice = (key: TermKey, value: string): HTMLElement => {
    const words = valueWords(key, value);
    const button = h('button', { type: 'button', class: 'chip' }, words);
    let state: 'any' | 'only' | 'not' = 'any';
    button.addEventListener('click', () => o.change(setTerm(o.line(), key, value, NEXT[state])));
    painters.push((s) => {
      state = stateOf(s, key, value);
      button.className = state === 'any' ? 'chip' : state === 'only' ? 'chip on' : 'chip out';
      const said = t(`search.state.${state}`, { v: words });
      button.setAttribute('aria-label', said);
      button.title = said;
    });
    return button;
  };
  /** A small field that adds one more piece on Enter or on leaving it. */
  const adder = (key: 'from' | 'tag', label: Key): HTMLElement => {
    const field = h('input', {
      type: 'text',
      class: 'padd',
      placeholder: t(label),
      'aria-label': t(label),
      autocapitalize: 'off',
      spellcheck: 'false',
    });
    const add = (): void => {
      const value = field.value.trim().replace(/^[@＠#＃]/, '');
      field.value = '';
      if (value) o.change(setTerm(o.line(), key, value, 'only'));
    };
    field.addEventListener('blur', add);
    field.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      add();
    });
    return field;
  };
  const recent = RECENT.map((value) => {
    const words = chipWords({
      key: 'since',
      values: [value],
      not: false,
      phrase: false,
      at: [0, 0],
    });
    const button = h(
      'button',
      { type: 'button', class: 'chip' },
      words ? t(words.key, { v: words.values[0] ?? '' }) : value,
    );
    let on = false;
    button.addEventListener('click', () =>
      o.change(setEdge(o.line(), 'since', on ? undefined : value)),
    );
    painters.push((s) => {
      on = edgeOf(s, 'since') === value;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
    return button;
  });
  /** A date field keeps what is being typed in it: it is drawn again only when the line's date changed elsewhere. */
  const day = (key: Edge, side: 'start' | 'end', label: Key): HTMLElement => {
    const slot = h('div', { class: 'sday' });
    let held: string | undefined | null = null;
    painters.push((s) => {
      const now = edgeOf(s, key);
      if (now === held) return;
      held = now;
      slot.querySelector<HTMLDialogElement>('dialog[open]')?.close();
      slot.replaceChildren(
        createPeriodField(side, label, asEdge(now, side), (next) => {
          held =
            next === undefined || next === ''
              ? undefined
              : typeof next === 'number'
                ? `@${next}`
                : next;
          o.change(setEdge(o.line(), key, held));
        }),
      );
    });
    return slot;
  };
  const mine = [choice('from', 'me'), choice('from', 'follows')];
  painters.push(() => {
    for (const button of mine) button.hidden = !o.signedIn();
  });
  const el = h(
    'div',
    { class: 'rpanel spanel' },
    row('search.people', ...mine, adder('from', 'filter.person')),
    row('search.kinds', ...['post', 'reply', 'repost', 'article'].map((v) => choice('is', v))),
    row('search.with', ...['image', 'video', 'link'].map((v) => choice('has', v))),
    row('search.languages', ...['ja', 'en'].map((v) => choice('lang', v))),
    row('search.tags', adder('tag', 'search.addTag')),
    row(
      'filter.range',
      ...recent,
      h(
        'div',
        { class: 'sdays' },
        h('span', { class: 'muted', 'aria-hidden': 'true' }, t('filter.start')),
        day('since', 'start', 'filter.start'),
        h('span', { class: 'muted', 'aria-hidden': 'true' }, t('filter.end')),
        day('until', 'end', 'filter.end'),
      ),
    ),
    h(
      'div',
      { class: 'muted shelp' },
      t('search.cycle'),
      h('button', { type: 'button', class: 'lnk', onclick: o.help }, t('search.help')),
    ),
  );
  return {
    el,
    paint(s: Search): void {
      for (const paint of painters) paint(s);
    },
    close: (): void => el.querySelector<HTMLDialogElement>('dialog[open]')?.close(),
  };
}
