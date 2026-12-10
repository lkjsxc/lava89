// The conversation head opens people, and extends the participant set through the existing directory picker.
import type { Author } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { openPopover } from '../wm/menus.ts';
import { createDmFind } from './dm-find.ts';
import { dmAuthor, dmNames, openMessage } from './dm-parts.ts';
import { faceButton, nameButton, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function createDmHead(
  env: ViewEnv,
  account: string,
  peers: readonly string[],
  readOnly = false, // the old-messages archive cannot start a new conversation
) {
  const el = h('div', { class: 'chead dm-head' });
  let people: ReadonlyMap<string, Author> = new Map(),
    signature = '',
    closePicker: (() => void) | undefined;
  // Adding a person was the only thing in a ⋯ here; it is the button itself, off at the 32-person limit.
  const full = peers.length >= 31;
  const more = h(
    'button',
    {
      class: 'icon',
      title: t(full ? 'dm.full' : 'dm.addPerson'),
      'aria-label': t(full ? 'dm.full' : 'dm.addPerson'),
      'aria-disabled': full ? true : null,
      'data-f': 'dm-add-person',
    },
    icon('userPlus'),
  );
  const add = (): void => {
    const find = createDmFind({
      env,
      exclude: () => new Set([account, ...peers]),
      choose(author, event) {
        closePicker?.();
        const next = [...peers, author.pubkey],
          names = new Map(people);
        names.set(author.pubkey, author);
        openMessage(env, next, dmNames(next, names), event);
      },
    });
    const panel = h(
      'div',
      { class: 'dm-picker' },
      h('div', { class: 'muted' }, t('dm.addPerson.hint')),
      find.input,
      find.results,
    );
    closePicker = openPopover(env.layer, more, panel, {
      closed: () => {
        find.dispose();
        closePicker = undefined;
      },
    });
    find.input.focus();
  };
  more.addEventListener('click', () => (full ? toast(env.layer, t('dm.full')) : add()));
  const offVisible = env.visible.subscribe((on) => {
    if (!on) closePicker?.();
  });
  return {
    el,
    update(next: ReadonlyMap<string, Author>): void {
      people = next;
      const sig = JSON.stringify(peers.map((key) => dmAuthor(people, key)));
      if (sig === signature) return;
      signature = sig;
      const faces = h(
        'div',
        { class: 'dm-head-faces' },
        peers.map((key) => faceButton(dmAuthor(people, key), env)),
      );
      const names = h(
        'div',
        { class: 'pmain pname' },
        peers.flatMap((key, i) => [i ? t('list.sep') : '', nameButton(dmAuthor(people, key), env)]),
        peers.length > 1
          ? h('span', { class: 'dm-count faint' }, t('dm.people', { n: peers.length + 1 }))
          : null,
      );
      el.replaceChildren(faces, names, ...(readOnly ? [] : [more]));
      env.setTitle(dmNames(peers, people));
    },
    dispose(): void {
      offVisible();
      closePicker?.();
      el.replaceChildren();
      people = new Map();
    },
  };
}
