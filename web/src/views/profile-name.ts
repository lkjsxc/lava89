// The name that heads a profile. It is shown whole, wrapping, up to about two lines; a name that is really a paragraph
// folds behind "Show more", because on a phone it pushed the buttons' person, About and notes off the screen.
import type { Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { cutName, HEADED, oneLine } from '../shared/names.ts';
import { displayName, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const unfolded = new WeakMap<ViewEnv, string>(); // the person whose name this tab shows whole

/** The name, and its toggle when it folds. A redraw keeps what the reader chose. */
export function profileName(a: Author, env: ViewEnv): (HTMLElement | null)[] {
  const short = cutName(a.name, HEADED);
  const name = h('bdi', { title: plainName(a) });
  if (short === oneLine(a.name)) {
    name.append(...h('bdi', null, displayName(a)).childNodes);
    return [name, null];
  }
  const toggle = h('button', { class: 'lnk pname-more', type: 'button' });
  const draw = (): void => {
    const open = unfolded.get(env) === a.pubkey;
    name.replaceChildren(
      ...h('bdi', null, displayName(open ? a : { ...a, name: short })).childNodes,
    );
    toggle.textContent = t(open ? 'note.less' : 'note.more');
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => {
    if (unfolded.get(env) === a.pubkey) unfolded.delete(env);
    else unfolded.set(env, a.pubkey);
    draw();
  });
  draw();
  return [name, toggle];
}
