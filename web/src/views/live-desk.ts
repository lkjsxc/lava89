// The head of a stream tab: the player, what the stream is (title, state, host and guests, summary) and the chat
// field. Like a channel, the chat reads newest first, so the field sits at the top right above the latest
// message. The head is one standing element updated in place as the engine sends the stream again, so the player
// keeps playing and half-typed text stays. Before the stream is known the head says what is happening instead.
import type { LiveRow, Query, Row, SubState } from '../engine/protocol.ts';
import { openExternal } from '../shared/external-links.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import { liveBadge, liveFacts, liveTitle } from './live-parts.ts';
import { createLivePlayer, playable } from './live-player.ts';
import { act } from './note-actions.ts';
import { copy, faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

/** NIP-53 sets no length; a chat line longer than this is a post, not a chat message. */
const CHAT_MAX = 2000;

function chatBox(env: ViewEnv, address: string): HTMLElement {
  const can = ability(env.engine);
  if (can === 'signed-out' || can === 'read-only')
    return h(
      'div',
      { class: 'rowhy lsay', 'data-f': 'read-only' },
      h('span', null, t(can === 'signed-out' ? 'live.chat.signedout' : 'live.chat.readonly')),
      h(
        'button',
        { class: 'lnk', type: 'button', onclick: () => env.open('account') },
        t(can === 'signed-out' ? 'bar.signedOut' : 'readonly.switch'),
      ),
    );
  const saved = loadViewState<{ say?: string }>(env.instance);
  const field = h('textarea', {
    rows: 1,
    maxlength: CHAT_MAX,
    placeholder: t('live.chat.say'),
    'aria-label': t('live.chat.say'),
    enterkeyhint: 'send',
    dir: 'auto',
    'data-f': 'focus',
  });
  field.value = saved.say ?? '';
  const send = h('button', { class: 'btn primary', type: 'button' }, t('live.chat.send'));
  let busy = false;
  // Grows with what is typed, up to five lines; empty, it is one line again.
  const grow = (): void => {
    field.style.height = '';
    if (field.value) field.style.height = `${Math.min(field.scrollHeight + 2, 120)}px`;
  };
  const keep = (): void => saveViewState(env.instance, { ...saved, say: field.value });
  const submit = async (): Promise<void> => {
    const text = field.value.trim();
    if (busy || !text) return;
    busy = true;
    send.textContent = t('live.chat.sending');
    send.setAttribute('aria-disabled', 'true');
    const ok = await act(env, (as) => ({
      a: 'publish',
      as,
      what: { k: 'note', draft: { text, live: address } },
    }));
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
  return h('div', { class: 'lsay' }, field, send);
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
  let shown = '';
  let can = ability(env.engine);
  const draw = (r: LiveRow): void => {
    const sig = JSON.stringify(r);
    if (sig === shown) return;
    shown = sig;
    const people = r.people.map((p) => faceButton(p, env, 'av sm'));
    replaceChildren(
      info,
      h('h2', { class: 'ltitle', dir: 'auto' }, liveTitle(r)),
      h('div', { class: 'lstate' }, liveBadge(r), liveFacts(r, env, 8)),
      h(
        'div',
        { class: 'lhost' },
        faceButton(r.host, env, 'av sm'),
        nameButton(r.host, env),
        people.length ? h('span', { class: 'lpeople' }, ...people) : null,
      ),
      r.summary ? h('p', { class: 'lsummary', dir: 'auto' }, r.summary) : null,
    );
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
  const offAccounts = env.engine.accounts.subscribe(() => {
    const now = ability(env.engine);
    if (!stream || now === can) return;
    can = now;
    replaceChildren(say, chatBox(env, stream.address));
  });
  o.slot.append(desk);
  menu();
  return {
    seat(_header, row) {
      if (row?.kind !== 'live') return;
      if (!stream) {
        player = createLivePlayer(env, row);
        replaceChildren(desk, player.el, info, say);
        replaceChildren(say, chatBox(env, row.address));
      } else player?.update(row);
      stream = row;
      draw(row);
    },
    status(s) {
      if (!stream) note.textContent = t(s.phase === 'cache' ? 'live.loading' : 'live.missing');
    },
    query: () => ({}),
    dispose() {
      offAccounts();
      player?.dispose();
    },
  };
}
