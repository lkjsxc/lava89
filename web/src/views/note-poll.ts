// A poll's options and results under its question (NIP-88, docs/design.md "Polls"). On its own row an open poll takes
// the reader's vote; inside a quote, and once it has ended, it is only read.
import type { Poll } from '../engine/protocol.ts';
import { countText, noteTime } from '../shared/format.ts';
import { h, setAttrs, syncChildren } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { ability, drawOff } from './can.ts';
import { segments } from './parts.ts';
import { pick, sendVote, voteOf } from './poll-vote.ts';
import type { ViewEnv } from './registry.ts';

/** What a new vote does not change: the note's body is kept while only the numbers move. */
export const pollShape = (poll: Poll | undefined): unknown =>
  poll && [poll.options.map((o) => [o.id, o.segments]), poll.multiple, poll.endsAt];

type Drawn = { poll: Poll; readonly env: ViewEnv; readonly id?: string };
const drawn = new WeakMap<HTMLElement, Drawn>();
const over = (poll: Poll): boolean => poll.endsAt !== undefined && poll.endsAt <= Date.now();

/** Every tile that shows this poll. */
function redraw(id: string): void {
  for (const el of document.querySelectorAll<HTMLElement>(`.poll[data-poll="${CSS.escape(id)}"]`))
    sync(el);
}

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
function sync(el: HTMLElement): void {
  const now = drawn.get(el);
  if (!now) return;
  const { poll, env, id } = now;
  const lang = getLang();
  const vote = id === undefined || over(poll) ? undefined : voteOf(env, id, poll);
  const can = ability(env.engine);
  poll.options.forEach((option, at) => {
    const line = el.querySelector<HTMLElement>(`:scope > .popts > :nth-child(${at + 1}) > *`);
    if (!line) return;
    const share = poll.voters ? Math.round((option.votes / poll.voters) * 100) : 0;
    const on = vote ? vote.picked.has(option.id) : option.mine;
    line.style.setProperty('--share', `${share}%`);
    line.classList.toggle('mine', on);
    if (line instanceof HTMLButtonElement) {
      line.disabled = !vote;
      setAttrs(line, { 'aria-pressed': on });
      drawOff(line, can);
    }
    const label = line.querySelector(':scope > .plabel');
    const box = line.querySelector(':scope > .pbox');
    const mark = line.querySelector(':scope > .pmine');
    syncChildren(line, [
      vote ? box : null,
      label,
      option.mine && !vote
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
  const foot = el.querySelector<HTMLElement>(':scope > .pfoot');
  if (!foot) return;
  const ready = vote !== undefined && (vote.unsent || vote.sending);
  // Said at the moment it matters: a poll elsewhere is usually secret.
  const said = ready ? t('poll.public') : footer(poll);
  const words = foot.querySelector<HTMLElement>(':scope > .psaid');
  if (words && words.textContent !== said) words.textContent = said;
  const send = foot.querySelector<HTMLButtonElement>(':scope > .btn');
  if (send && vote) {
    const label = t(poll.options.some((o) => o.mine) ? 'poll.change' : 'poll.vote');
    if (send.textContent !== label) send.textContent = label;
    send.disabled = vote.sending;
    setAttrs(send, { 'aria-busy': vote.sending || null });
  }
  if (send) send.hidden = !ready;
  foot.classList.toggle('open', vote !== undefined);
  foot.hidden = !said && !vote;
}

export function syncPoll(el: HTMLElement, poll: Poll): void {
  const now = drawn.get(el);
  if (now) now.poll = poll;
  sync(el);
}

/** `id`: the poll's own row, where the reader can vote. Without it the poll is only read. */
export function pollBlock(poll: Poll, env: ViewEnv, inside = false, id?: string): HTMLElement {
  const votes = id !== undefined && !over(poll);
  const choose = (option: string) => (event: Event) => {
    event.stopPropagation();
    const now = drawn.get(el);
    if (!now || id === undefined) return;
    pick(env, id, now.poll, option);
    redraw(id);
  };
  const el = h(
    'div',
    { class: 'poll', 'data-poll': id ?? null },
    h(
      'ul',
      { class: 'popts', 'aria-label': t('kind.1068') },
      poll.options.map((option, at) => {
        const label = h(
          'span',
          { class: 'plabel' },
          segments(option.segments, env, inside || votes),
        );
        return h(
          'li',
          {},
          votes
            ? h(
                'button',
                { type: 'button', 'data-f': `poll-${at}`, onclick: choose(option.id) },
                h('span', { class: poll.multiple ? 'pbox many' : 'pbox' }, icon('check')),
                label,
              )
            : h('div', {}, label),
        );
      }),
    ),
    h(
      'div',
      { class: 'pfoot' },
      h('span', { class: 'psaid' }),
      votes
        ? h('button', {
            type: 'button',
            class: 'btn primary',
            'data-f': 'poll-send',
            onclick: (event: Event) => {
              event.stopPropagation();
              const now = drawn.get(el);
              if (now) void sendVote(env, id, now.poll, () => redraw(id));
            },
          })
        : null,
    ),
  );
  drawn.set(el, { poll, env, ...(id === undefined ? {} : { id }) });
  sync(el);
  return el;
}

/** The numbers of a drawn note's own poll, never those of a poll it quotes. */
export function patchPoll(note: Element, poll: Poll | undefined): void {
  const el = poll && note.querySelector<HTMLElement>('.poll:not(.quote .poll)');
  if (poll && el) syncPoll(el, poll);
}
