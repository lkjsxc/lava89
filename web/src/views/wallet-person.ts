import type { Engine } from '../engine/client.ts';
import type { Author, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { learnPerson } from '../shared/people.ts';
import { option, type Quiet, quietLine } from './compose-mention-menu.ts';
import { createMentionRequest } from './compose-mention-request.ts';
import { avatar, plainName } from './parts.ts';
import { personAddresses } from './person-address.ts';

export function createWalletPerson(engine: Engine, draw: () => void) {
  const pending = createMentionRequest(engine);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let query = '';
  let picked: Author | undefined;
  let rows: Author[] = [];
  let quiet: Quiet = 'loading';
  let index = 0;
  function stop() {
    clearTimeout(timer);
    pending.close();
  }
  function reset() {
    stop();
    query = '';
    picked = undefined;
    rows = [];
    index = 0;
  }
  function take(a: Author) {
    reset();
    picked = learnPerson(a);
    draw();
  }
  function search(v: string) {
    stop();
    query = v;
    rows = [];
    index = 0;
    quiet = 'loading';
    if (v.trim())
      timer = setTimeout(() => {
        const raw = v.trim();
        const ref = personAddresses(raw).find((a) => a.text === raw)?.bech32;
        pending.ask(
          ref
            ? { source: 'people', ref }
            : { source: 'people', text: raw, account: engine.me() || undefined },
          {
            rows(values: readonly Row[]) {
              rows = values
                .filter((r) => r.kind === 'person')
                .map((r) => r.author)
                .slice(0, 6);
              index = Math.min(index, Math.max(0, rows.length - 1));
              quiet = 'none';
              pending.settled();
              draw();
            },
            state(s) {
              if (s.phase === 'failed') {
                quiet = 'failed';
                draw();
              }
            },
          },
          () => {
            quiet = 'failed';
            draw();
          },
        );
      }, 180);
    draw();
  }
  function render(disabled: boolean): HTMLElement {
    return h(
      'div',
      { class: 'wfield' },
      h('span', null, t('wtab.send.to')),
      picked
        ? h(
            'div',
            { class: 'wform' },
            h(
              'div',
              { class: 'wincoming-person wrecipient' },
              avatar(picked, 'av sm'),
              h('span', { class: 'clip' }, plainName(picked)),
            ),
            h(
              'button',
              {
                class: 'btn',
                type: 'button',
                disabled,
                'data-f': 'wallet-clear-person',
                'aria-label': t('wtab.send.clear'),
                onclick: () => {
                  reset();
                  draw();
                },
              },
              '×',
            ),
          )
        : h(
            'div',
            { class: 'wperson-search' },
            h('input', {
              type: 'text',
              value: query,
              disabled,
              autocomplete: 'off',
              placeholder: t('wtab.send.personPlaceholder'),
              'data-f': 'wallet-person',
              'aria-label': t('wtab.send.to'),
              role: 'combobox',
              'aria-expanded': !!query && !disabled,
              oninput: (e) => search((e.currentTarget as HTMLInputElement).value),
              onkeydown: (event) => {
                const e = event as KeyboardEvent;
                if (e.isComposing || !rows.length) return;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  index = (index + rows.length + (e.key === 'ArrowDown' ? 1 : -1)) % rows.length;
                  draw();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  take(rows[index]!);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  search('');
                }
              },
            }),
            query && !disabled
              ? h(
                  'div',
                  { class: 'mention-menu wperson-menu', role: 'listbox' },
                  ...rows.map((a, i) => option(a, i === index, () => take(a))),
                  rows.length ? null : quietLine(quiet, query),
                )
              : null,
          ),
    );
  }
  return {
    reset,
    stop,
    render,
    resume() {
      if (query && !picked) search(query);
    },
    get picked() {
      return picked;
    },
  };
}
