// One old NIP-04 room, read-only. It has no editor, reply or seen marking, and never shows unread: the engine
// returns the archive with zero unread and this view does not ask for anything else.
import type { Account } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { pressed, typing } from '../shared/keys.ts';
import { loadViewState } from '../shared/view-state.ts';
import { createDmHead } from './dm-head.ts';
import { dmEnd, dmPeople } from './dm-parts.ts';
import { createDmStream } from './dm-stream.ts';
import { dmVisible, mountDmSurface } from './dm-surface.ts';
import { createDmWindow } from './dm-window.ts';
import { oldMessagesNote } from './old-messages.ts';
import type { ViewEnv } from './registry.ts';

type State = { conversation?: string; participants?: readonly string[] };
export function mountOldMessage(el: HTMLElement, env: ViewEnv): () => void {
  return mountDmSurface(el, env, (account) => mountRoom(el, env, account));
}
function mountRoom(el: HTMLElement, env: ViewEnv, account: Account): () => void {
  const saved = loadViewState<State>(env.instance),
    owner = account.author.pubkey;
  const peers = [...new Set(saved.participants ?? [])].filter((key) => key !== owner).slice(0, 31);
  const list = h('div', { class: 'list dm-list' }),
    end = h('div');
  let stopped = false;
  const conversation = saved.conversation;
  if (!conversation) {
    el.replaceChildren(h('div', { class: 'fstate muted' }, oldMessagesNote()));
    return () => el.replaceChildren();
  }
  const stream = createDmStream({
    env,
    account: owner,
    peers,
    archive: { conversation },
    anchor: (): string | undefined => window.anchor(),
    changed: () => draw(),
  });
  const head = createDmHead(env, owner, peers, true);
  const window = createDmWindow({
    el,
    list,
    env,
    readOnly: true,
    reply: () => undefined,
    hold: () => () => undefined,
    moved: () => older(),
  });
  el.replaceChildren(h('div', { class: 'cdesk' }, head.el, oldMessagesNote()), list, end);
  function draw(): void {
    if (stopped) return;
    const snapshot = stream.snapshot(),
      people = dmPeople(snapshot, account);
    head.update(people);
    window.draw(
      stream.rows().map((m) => ({ ...m, unread: false })),
      people,
    );
    end.replaceChildren(
      dmEnd(snapshot, stream.rows().length, stream.loading(), stream.open, false, true),
    );
    requestAnimationFrame(older);
  }
  function older(): void {
    if (stopped || !dmVisible(env) || stream.loading()) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 160) stream.more();
  }
  const scroll = (): void => {
    window.scroll();
    older();
  };
  const key = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || typing(event) || !dmVisible(env)) return;
    if (pressed(event, 'next')) {
      event.preventDefault();
      window.move(1);
    } else if (pressed(event, 'prev')) {
      event.preventDefault();
      window.move(-1);
    } else if (pressed(event, 'top')) {
      event.preventDefault();
      el.scrollTop = 0;
    }
  };
  el.addEventListener('scroll', scroll, { passive: true });
  el.addEventListener('keydown', key);
  const off = env.visible.subscribe(older);
  return () => {
    stopped = true;
    off();
    el.removeEventListener('scroll', scroll);
    el.removeEventListener('keydown', key);
    head.dispose();
    stream.dispose();
    window.dispose();
  };
}
