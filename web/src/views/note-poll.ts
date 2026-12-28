// A poll's options and results under its question (NIP-88, docs/design.md "Polls"). Read only: nothing here is pressed.
import type { Poll } from '../engine/protocol.ts';
import { countText, noteTime } from '../shared/format.ts';
import { h, syncChildren } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { segments } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** What a new vote does not change: the note's body is kept while only the numbers move. */
export const pollShape = (poll: Poll | undefined): unknown =>
  poll && [poll.options.map((o) => [o.id, o.segments]), poll.multiple, poll.endsAt];

function footer(poll: Poll): string {
  const lang = getLang();
  const now = Date.now();
  const end = poll.endsAt;
  return [
    poll.voters
      ? t('poll.voters', { n: countText(poll.voters, poll.read === 'partial', lang) })
      : poll.read === 'yes'
        ? t('poll.none')
        : null,
    poll.multiple ? t('poll.multiple') : null,
    end === undefined
      ? null
      : t(end > now ? 'poll.ends' : 'poll.ended', {
          when: noteTime(end, now, { relative: false, lang }),
        }),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** Numbers, bars and the reader's own mark, on the options already drawn. */
export function syncPoll(el: HTMLElement, poll: Poll): void {
  const lang = getLang();
  poll.options.forEach((option, at) => {
    const line = el.querySelector<HTMLElement>(`:scope > .popts > :nth-child(${at + 1})`);
    if (!line) return;
    const share = poll.voters ? Math.round((option.votes / poll.voters) * 100) : 0;
    line.style.setProperty('--share', `${share}%`);
    line.classList.toggle('mine', option.mine);
    const label = line.querySelector(':scope > .plabel');
    const mark = line.querySelector(':scope > .pmine');
    syncChildren(line, [
      label,
      option.mine
        ? (mark ?? h('span', { class: 'pmine', role: 'img', title: t('poll.mine') }, icon('check')))
        : null,
      poll.voters
        ? h(
            'span',
            { class: 'pnum' },
            h('span', {}, countText(option.votes, poll.read === 'partial', lang)),
            ` ${share}%`,
          )
        : null,
    ]);
  });
  const foot = footer(poll);
  const line = el.querySelector<HTMLElement>(':scope > .pfoot');
  if (line && line.textContent !== foot) line.textContent = foot;
  if (line) line.hidden = !foot;
}

export function pollBlock(poll: Poll, env: ViewEnv, inside = false): HTMLElement {
  const el = h(
    'div',
    { class: 'poll' },
    h(
      'ul',
      { class: 'popts', 'aria-label': t('kind.1068') },
      poll.options.map((option) =>
        h('li', {}, h('span', { class: 'plabel' }, segments(option.segments, env, inside))),
      ),
    ),
    h('div', { class: 'pfoot' }),
  );
  syncPoll(el, poll);
  return el;
}

/** The numbers of a drawn note's own poll, never those of a poll it quotes. */
export function patchPoll(note: Element, poll: Poll | undefined): void {
  const el = poll && note.querySelector<HTMLElement>('.poll:not(.quote .poll)');
  if (poll && el) syncPoll(el, poll);
}
