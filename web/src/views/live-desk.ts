// The head of a stream tab: the player, what the stream is (title, state, host and guests, summary) and the chat
// field. Like a channel, the chat reads newest first, so the field sits at the top right above the latest
// message. The head is one standing element updated in place as the engine sends the stream again, so the player
// keeps playing and half-typed text stays. Before the stream is known the head says what is happening instead, and
// once the engine stops sending it the head retires (see `retire`).
import type { LiveRow, Query, Row, SubState } from '../engine/protocol.ts';
import { openExternal } from '../shared/external-links.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import { liveBadge, liveFacts, liveHost, liveTitle } from './live-parts.ts';
import { createLivePlayer, playable } from './live-player.ts';
import { act } from './note-actions.ts';
import { copy, faceButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** NIP-53 sets no length; a chat line longer than this is a post, not a chat message. */
const CHAT_MAX = 2000;

/** Typed lines by `${account} ${stream}`; bound: the newest SAY_KEEP non-empty lines of this tab. */
type Say = { say?: Record<string, string> };
const SAY_KEEP = 8;

/** The chat field for one account in one stream. A half-typed line belongs to both: it is saved with them and only
 * comes back for the same pair, and a send goes out only as the account the field was made for. `retire` cuts the
 * box loose (account switch, stream gone), so a late send result can no longer touch the field or the saved line. */
function chatBox(env: ViewEnv, address: string): { el: HTMLElement; retire(): void } {
  const can = ability(env.engine);
  if (can === 'signed-out' || can === 'read-only')
    return {
      el: h(
        'div',
        { class: 'rowhy lsay', 'data-f': 'read-only' },
        h('span', null, t(can === 'signed-out' ? 'live.chat.signedout' : 'live.chat.readonly')),
        h(
          'button',
          { class: 'lnk', type: 'button', onclick: () => env.open('account') },
          t(can === 'signed-out' ? 'bar.signedOut' : 'readonly.switch'),
        ),
      ),
      retire: () => {},
    };
  const owner = env.engine.me();
  const pair = `${owner} ${address}`;
  let live = true;
  const saved = loadViewState<Say>(env.instance);
  const field = h('textarea', {
    rows: 1,
    maxlength: CHAT_MAX,
    placeholder: t('live.chat.say'),
    'aria-label': t('live.chat.say'),
    enterkeyhint: 'send',
    dir: 'auto',
    'data-f': 'focus',
  });
  field.value = (typeof saved.say === 'object' && saved.say?.[pair]) || '';
  const send = h('button', { class: 'btn primary', type: 'button' }, t('live.chat.send'));
  let busy = false;
  // Grows with what is typed, up to five lines; empty, it is one line again.
  const grow = (): void => {
    field.style.height = '';
    if (field.value) field.style.height = `${Math.min(field.scrollHeight + 2, 120)}px`;
  };
  const keep = (): void => {
    if (!live) return;
    const now = loadViewState<Say>(env.instance);
    const lines = Object.entries(typeof now.say === 'object' ? now.say : {}).filter(
      ([k]) => k !== pair,
    );
    if (field.value) lines.push([pair, field.value]);
    saveViewState(env.instance, { ...now, say: Object.fromEntries(lines.slice(-SAY_KEEP)) });
  };
  const submit = async (): Promise<void> => {
    const text = field.value.trim();
    if (busy || !text || !live || env.engine.me() !== owner) return;
    busy = true;
    send.textContent = t('live.chat.sending');
    send.setAttribute('aria-disabled', 'true');
    const ok = await act(env, () => ({
      a: 'publish',
      as: owner,
      what: { k: 'note', draft: { text, live: address } },
    }));
    if (!live) return;
    busy = false;
    send.textContent = t('live.chat.send');
    send.removeAttribute('aria-disabled');
    // Sent text leaves the field only if nothing new was typed meanwhile.
    if (ok && field.value.trim() === text) (field.value = ''), keep(), grow();
  };
  field.addEventListener('input', () => (keep(), grow()));
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) e.preventDefault(), void submit();
  });
  send.addEventListener('click', () => void submit());
  requestAnimationFrame(grow);
  return { el: h('div', { class: 'lsay' }, field, send), retire: () => void (live = false) };
}

export function mountLiveDesk(o: { env: ViewEnv; slot: HTMLElement }): {
  seat(header: HTMLElement | undefined, row: Row | undefined): void;
  status(s: SubState): void;
  query(): Partial<Query>;
  dispose(): void;
} {
  const { env } = o;
  const info = h('div', { class: 'linfo' });
  const say = h('div', { class: 'lsayslot' });
  const note = h('div', { class: 'fstate muted lwait' });
  const desk = h('div', { class: 'ldesk' }, note);
  let stream: LiveRow | undefined;
  let player: ReturnType<typeof createLivePlayer> | undefined;
  let box: ReturnType<typeof chatBox> | undefined;
  let shown = '';
  let account = env.engine.me();
  let can = ability(env.engine);
  let phase: SubState['phase'] = 'cache';
  let gone = false;
  let headed = false;
  // An answer counts only once it is for the account the desk was told about; the feed may reopen first.
  const settled = (): boolean => phase !== 'cache' && env.engine.me() === account;
  const draw = (r: LiveRow): void => {
    const sig = JSON.stringify(r);
    if (sig === shown) return;
    shown = sig;
    const people = r.people.map((p) => faceButton(p, env, 'av sm'));
    replaceChildren(
      info,
      h('h2', { class: 'ltitle', dir: 'auto' }, liveTitle(r)),
      h('div', { class: 'lstate' }, liveBadge(r), liveFacts(r, env, 8)),
      liveHost(r, env, people.length ? h('span', { class: 'lpeople' }, ...people) : null),
      r.summary ? h('p', { class: 'lsummary', dir: 'auto' }, r.summary) : null,
    );
  };
  const chat = (address: string): void => {
    box?.retire();
    box = chatBox(env, address);
    replaceChildren(say, box.el);
  };
  // The engine sends a stream's head only while the reader may see it; when it stops (deleted, expired, muted, or not
  // there for a new account), the player, the facts and the chat field all go, so nothing acts on a stale stream.
  const retire = (): void => {
    if (!stream) return;
    box?.retire(), (box = undefined);
    player?.dispose(), (player = undefined);
    stream = undefined;
    shown = '';
    gone = true;
    note.textContent = t('live.gone');
    replaceChildren(desk, note);
  };
  const menu = (): void =>
    env.menu(() => {
      const r = stream;
      if (!r) return [];
      const url = playable(r);
      return [
        { label: t('live.copyAddress'), run: () => void copy(env, r.naddr) },
        ...(url ? [{ label: t('live.copyStream'), run: () => void copy(env, url) }] : []),
        {
          label: t('live.openElsewhere'),
          run: () => openExternal(`https://njump.me/${encodeURIComponent(r.naddr)}`),
        },
      ];
    });
  const offAccounts = env.engine.accounts.subscribe((a) => {
    const now = ability(env.engine);
    const switched = (a.active ?? '') !== account;
    if (!switched && now === can) return;
    account = a.active ?? '';
    can = now;
    // The feed asks again for the new account; until it answers, its old answer says nothing about this one.
    if (switched) phase = 'cache';
    if (stream) chat(stream.address);
  });
  o.slot.append(desk);
  menu();
  return {
    seat(_header, row) {
      headed = row?.kind === 'live';
      if (row?.kind !== 'live') {
        if (settled()) retire();
        return;
      }
      if (!stream) {
        player = createLivePlayer(env, row);
        replaceChildren(desk, player.el, info, say);
        chat(row.address);
      } else player?.update(row);
      stream = row;
      gone = false;
      draw(row);
    },
    status(s) {
      phase = s.phase;
      if (stream && !headed && settled()) retire();
      if (!stream)
        note.textContent = t(
          gone ? 'live.gone' : s.phase === 'cache' ? 'live.loading' : 'live.missing',
        );
    },
    query: () => ({}),
    dispose() {
      offAccounts();
      box?.retire();
      player?.dispose();
    },
  };
}
