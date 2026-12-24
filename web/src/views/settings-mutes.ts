// Mutes in Settings: one list grouped People, Words, Hashtags, Threads. Each row has its target, a Public|Private
// choice (a lock marks Private) and remove. The Worker owns cancel windows. Older Workers use a short local batch.
// An unavailable private list has its own status (docs/mute-traffic.md).
import { hasActionWindows } from '../engine/action-window-types.ts';
import type { Account, MuteRow, MuteTarget, Row, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { sentenceName } from '../shared/names.ts';
import type { Disposer } from '../shared/signal.ts';
import { type Keyed, reconcile, watchList } from './lists.ts';
import { createMuteBatch, targetKey } from './mute-batch.ts';
import { act } from './note-actions.ts';
import { faceButton, nameButton, plainName, toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import type { Entry } from './settings-entry.ts';
import { entryOf, removeButton } from './settings-lists.ts';

type Visibility = 'public' | 'private';
const GROUPS = [
  ['person', 'mutes.people'],
  ['word', 'mutes.words'],
  ['hashtag', 'mutes.hashtags'],
  ['thread', 'mutes.threads'],
] as const satisfies readonly [MuteTarget['k'], Key][];

const nameOf = (r: MuteRow): string =>
  r.target.k === 'person'
    ? r.author
      ? plainName(r.author)
      : t('mute.person')
    : r.target.k === 'word'
      ? r.target.word
      : r.target.k === 'hashtag'
        ? `#${r.target.tag}`
        : (r.excerpt ?? t('mute.thread'));

/** Why Private is not offered, or undefined when it is. A signer that cannot encrypt, a list not yet read or
 * unreadable: the choice says so and defaults to Public. */
export function privateWhy(
  account: Account | undefined,
  state: SubState | undefined,
): Key | undefined {
  if (!account || account.signer === 'none') return 'mutes.off.readonly';
  const phase = state?.privateLists?.phase;
  if (phase === 'unsupported') return 'mutes.off.unsupported';
  if (phase === 'failed') return 'mutes.off.failed';
  if (phase === 'loading' || !phase) return 'mutes.off.loading';
  return undefined;
}

export function visibilityChoice(
  what: string,
  value: Visibility,
  set: (v: Visibility) => void,
  off: boolean,
): HTMLElement {
  const label = t('mutes.visibility', { what });
  const choice = (v: Visibility): HTMLElement =>
    h(
      'button',
      {
        type: 'button',
        class: `chip${v === value ? ' on' : ''}`,
        'data-f': `vis-${v}`,
        'data-visibility': v,
        'aria-pressed': String(v === value),
        disabled: v === 'private' && off && value !== 'private',
        onclick: () => v !== value && set(v),
      },
      v === 'private' ? icon('lock') : null,
      t(`mutes.${v}`),
    );
  return h(
    'div',
    { class: 'seg-ctl mvis', role: 'group', 'aria-label': label },
    choice('public'),
    choice('private'),
  );
}

export function mutesEntry(env: ViewEnv): { entry: Entry; dispose: Disposer } {
  let rows: MuteRow[] = [];
  let loaded = false;
  let state: SubState | undefined;
  const account = (): Account | undefined =>
    env.engine.accounts.get().accounts.find((a) => a.author.pubkey === env.engine.me());
  const batch = createMuteBatch(
    (edits) => act(env, (as) => ({ a: 'mute.edit', as, edits })),
    () => draw(),
  );
  const edit = (target: MuteTarget, on: boolean, visibility?: Visibility): void => {
    const change = { target, on, ...(visibility ? { visibility } : {}) };
    if (hasActionWindows(env.engine)) void act(env, (as) => ({ a: 'mute', as, ...change }));
    else batch.push(change);
  };

  const row = (r: MuteRow): HTMLElement => {
    const { target } = r;
    const name = nameOf(r);
    const what =
      target.k === 'person' && r.author
        ? [faceButton(r.author, env, 'av sm'), nameButton(r.author, env)]
        : target.k === 'thread'
          ? h(
              'button',
              { class: 'lnk clip', onclick: () => env.open('thread', { id: target.id }) },
              r.author ? `${plainName(r.author)}: ${name}` : name,
            )
          : h('span', { class: 'clip' }, name);
    const was = r.visibility ?? 'public';
    const drop = (): void => {
      edit(target, false);
      if (!hasActionWindows(env.engine))
        toast(env.layer, t('mute.removed', { what: sentenceName(name) }), () =>
          edit(target, true, was),
        );
    };
    return h(
      'div',
      { class: 'srow mrow', 'data-visibility': was },
      what,
      visibilityChoice(name, was, (v) => edit(target, true, v), !!privateWhy(account(), state)),
      removeButton(name, drop),
    );
  };

  const why = h('div', { class: 'muted mnote', role: 'status' });
  const none = h('div', { class: 'muted snone' });
  const groups = GROUPS.map(([k, label]) => {
    const list = h('div', { class: 'slist' });
    const head = h('h4', { class: 'mhead' }, t(label));
    const box = h('div', { class: 'mgroup', 'data-group': k, hidden: true }, head, list);
    return { k, box, list, cache: new Map() as Keyed };
  });

  // The add form: a word, or a #hashtag, and the choice. People and threads are muted from a note's menu.
  let choice: Visibility = 'private'; // what the reader picked; Public is used while Private is not offered
  const field = h('input', {
    type: 'text',
    placeholder: t('mutes.add.placeholder'),
    'aria-label': t('mutes.add.label'),
    autocapitalize: 'off',
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: () => field.removeAttribute('aria-invalid'),
  });
  const pick = h('span', { class: 'mpick' });
  const commit = (): void => {
    const text = field.value.trim();
    if (!text) return;
    const hash = /^[#＃]/.test(text);
    const tag = text.replace(/^[#＃]+/, '');
    const target: MuteTarget | undefined = hash
      ? tag && !/\s/.test(tag)
        ? { k: 'hashtag', tag }
        : undefined
      : { k: 'word', word: text };
    if (!target) return void field.setAttribute('aria-invalid', 'true');
    const key = targetKey(target);
    if (batch.view(rows).some((r) => targetKey(r.target) === key))
      return void toast(env.layer, t('list.already'));
    edit(target, true, effective());
    field.value = '';
  };
  const effective = (): Visibility => (privateWhy(account(), state) ? 'public' : choice);
  const newPublic = h('div', { class: 'muted mnote', hidden: true }, t('mutes.add.public'));
  const form = h(
    'form',
    {
      class: 'addrow madd',
      onsubmit: (e) => {
        e.preventDefault();
        commit();
      },
    },
    field,
    pick,
    h('button', { class: 'btn', type: 'submit' }, t('list.add')),
  );

  function draw(): void {
    batch.settle();
    const shown = batch.view(rows);
    const off = privateWhy(account(), state);
    for (const g of groups) {
      const mine = shown.filter((r) => r.target.k === g.k);
      reconcile(g.list, g.cache, mine, row);
      g.box.hidden = mine.length === 0;
    }
    // Never "nothing is muted" while the private part is unknown or unreadable: that would say what is not known.
    why.textContent = off ? t(off) : '';
    newPublic.hidden = !off;
    none.textContent = !loaded ? t('feed.loading') : shown.length || off ? '' : t('mutes.none');
    pick.replaceChildren(
      visibilityChoice(
        t('mutes.add.label'),
        effective(),
        (v) => {
          choice = v;
          draw();
        },
        !!off,
      ),
    );
  }

  const off = watchList(env, 'mutes', (r: readonly Row[], done, next) => {
    rows = r.filter((x): x is MuteRow => x.kind === 'mute');
    loaded = done;
    state = next;
    draw();
  });
  const unsubscribe = env.engine.accounts.subscribe(draw);
  draw();
  const entry = entryOf(
    'set.mutes',
    h('div', { class: 'mutes' }, why, ...groups.map((g) => g.box), none),
    form,
    newPublic,
  );
  return {
    entry,
    dispose: () => {
      batch.dispose();
      unsubscribe();
      off();
    },
  };
}
