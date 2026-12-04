// Create: make a set (title, description, emoji from image files or addresses, a cover), see it as others will, and
// publish it, optionally adding it to the reader's own emoji; or edit or delete one of the reader's sets. The
// engine signs and validates; publishing and adding are two writes, shown apart, and only the failed one is retried.
import {
  deleteOwnEmojiSet,
  emojiSetCapability,
  newEmojiSetIdentifier,
  saveOwnEmojiSet,
  setEmojiSetSaved,
} from '../engine/emoji-sets.ts';
import type { EmojiDiscoveryRow, EmojiSetDraft } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { confirmNodes, coverNodes, createMakerForm } from './emoji-maker-form.ts';
import { createItems } from './emoji-maker-items.ts';
import { createPreview } from './emoji-maker-preview.ts';
import { busy, idle, type Step, settle, stepLine, track } from './emoji-maker-status.ts';
import type { Home, Part } from './emoji-tab.ts';
import { toast } from './parts.ts';

export function createMaker(
  home: Home,
): Part & { edit(row: EmojiDiscoveryRow): void; newSet(): void } {
  const { env } = home;
  let editing: EmojiDiscoveryRow | undefined;
  let identifier: string | undefined; // Generated once per new set and kept for every retry.
  let address = '';
  let pub: Step = idle();
  let mem: Step = idle();
  let del = false; // The delete confirmation is open.
  let kind: 'publish' | 'delete' = 'publish'; // What the first status line is about.
  let serial = 0;
  let sent = ''; // The draft last published, so the same one is not offered for publishing again.
  const items = createItems(env, () => changed());
  const preview = createPreview(env);
  const {
    title,
    about,
    keep,
    heading,
    why,
    problem,
    steps,
    coverLine,
    publish,
    remove,
    confirm,
    addFiles,
    keepRow,
    form,
    root,
  } = createMakerForm(env, items, preview, {
    changed: () => changed(),
    run: () => void run(),
    reset: () => reset(),
    askDelete: () => ((del = true), changed()),
  });
  const live = (n: number, as: string) => (): boolean => n === serial && env.engine.me() === as;
  const draft = (): EmojiSetDraft => {
    const description = about.value.trim();
    const cover = items.cover();
    return {
      identifier,
      title: title.value.trim(),
      ...(description ? { description } : {}),
      ...(cover ? { image: cover } : {}),
      emojis: items.items().map((i) => ({ code: i.code, url: i.url })),
    };
  };
  const blocked = (): string | undefined => {
    const can = emojiSetCapability(env.engine);
    if (can !== 'writable') return t(`ecat.make.why.${can}`);
    if (!title.value.trim()) return t('ecat.make.noTitle');
    const p = items.problem();
    return p ? t(p) : undefined;
  };
  async function run(): Promise<void> {
    if (blocked() || busy(pub) || busy(mem)) return;
    const as = env.engine.me();
    const n = ++serial;
    const ok = live(n, as);
    const retryMembership = pub.phase === 'done' && mem.phase === 'failed';
    if (retryMembership) {
      mem = { phase: 'signing', n: 0 };
      changed();
      const result = await setEmojiSetSaved(env.engine, address, true, track(mem, ok, changed));
      if (ok())
        settle(mem, result.error?.code === 'emoji-duplicate' ? { ...result, ok: true } : result),
          changed();
      return;
    }
    identifier ??= editing?.identifier ?? newEmojiSetIdentifier(title.value.trim());
    const save = !editing && keep.checked;
    kind = 'publish';
    sent = JSON.stringify(draft());
    pub = { phase: 'signing', n: 0 };
    mem = save ? { phase: 'waiting', n: 0 } : idle();
    del = false;
    changed();
    const result = await saveOwnEmojiSet(
      env.engine,
      draft(),
      save,
      track(pub, ok, changed),
      track(mem, ok, changed),
    );
    if (!ok()) return;
    address = result.address;
    settle(pub, result.publication);
    if (save) settle(mem, result.membership);
    if (pub.phase === 'done' && !editing)
      toast(env.layer, t('ecat.make.published', { title: title.value.trim() }));
    changed();
  }
  async function erase(): Promise<void> {
    const row = editing;
    if (!row || busy(pub) || busy(mem)) return;
    const as = env.engine.me();
    const n = ++serial;
    const ok = live(n, as);
    del = false;
    kind = 'delete';
    pub = { phase: 'signing', n: 0 };
    mem = row.membershipKnown && !row.saved ? idle() : { phase: 'waiting', n: 0 };
    changed();
    const result = await deleteOwnEmojiSet(
      env.engine,
      row,
      track(pub, ok, changed),
      track(mem, ok, changed),
    );
    if (!ok()) return;
    settle(pub, result.publication);
    settle(mem, result.membership);
    if (pub.phase !== 'done') return changed();
    toast(env.layer, t('ecat.make.deleted', { title: row.title }));
    const [p, m] = [pub, mem];
    reset();
    if (m.phase !== 'failed') return home.go('mine');
    // The set is gone but it is still in the reader's emoji: say so and offer only that removal again.
    [kind, pub, mem, address] = ['delete', p, m, row.address];
    changed();
  }
  async function unkeep(): Promise<void> {
    if (busy(mem) || !address) return;
    const ok = live(++serial, env.engine.me());
    mem = { phase: 'signing', n: 0 };
    changed();
    const result = await setEmojiSetSaved(env.engine, address, false, track(mem, ok, changed));
    if (ok()) settle(mem, result), changed();
  }
  function reset(): void {
    serial++;
    kind = 'publish';
    editing = undefined;
    identifier = undefined;
    address = '';
    pub = idle();
    mem = idle();
    del = false;
    title.value = about.value = '';
    keep.checked = true;
    items.clear();
    changed();
  }
  const published = (): boolean => pub.phase === 'done' && !busy(mem);
  function changed(): void {
    const can = emojiSetCapability(env.engine);
    heading.textContent = editing
      ? t('ecat.make.editing', { title: editing.title })
      : t('ecat.make.new');
    replaceChildren(
      why,
      can === 'writable' ? null : h('p', { class: 'muted' }, t(`ecat.make.why.${can}`)),
      can === 'signed-out'
        ? h(
            'button',
            { class: 'btn', type: 'button', onclick: () => env.open('account') },
            t('bar.signedOut'),
          )
        : null,
    );
    const reason = blocked();
    const working = busy(pub) || busy(mem);
    const retryMembership = pub.phase === 'done' && mem.phase === 'failed';
    publish.textContent = retryMembership
      ? t('ecat.make.retryKeep')
      : editing
        ? t('ecat.make.saveEdit')
        : t('ecat.make.publish');
    const unchanged =
      pub.phase === 'done' && kind === 'publish' && sent === JSON.stringify(draft());
    publish.disabled = working || (!!reason && !retryMembership) || (unchanged && !retryMembership);
    problem.textContent = working || can !== 'writable' ? '' : (reason ?? '');
    remove.hidden = !editing;
    remove.disabled = working;
    addFiles.disabled = can !== 'writable';
    keepRow.hidden = !!editing;
    const n = items.items().length;
    const count = form.querySelector('.emk-count');
    if (count) count.textContent = n ? t('emoji.count', { n }) : '';
    const cover = items.cover();
    const foreign = cover && !items.items().some((i) => i.url === cover);
    replaceChildren(coverLine, foreign ? coverNodes(() => items.clearCover()) : null);
    replaceChildren(
      confirm,
      del && editing
        ? confirmNodes(
            editing.title,
            () => void erase(),
            () => ((del = false), changed()),
          )
        : null,
    );
    const open =
      kind === 'publish' && published() && address
        ? (): void => home.card.open({ address })
        : undefined;
    replaceChildren(
      steps,
      kind === 'delete'
        ? stepLine(
            'ecat.make.stepDelete',
            pub,
            { done: 'ecat.make.onRelays', one: 'ecat.make.onRelay1' },
            () => void erase(),
          )
        : stepLine(
            'ecat.make.stepSet',
            pub,
            { done: 'ecat.make.onRelays', one: 'ecat.make.onRelay1' },
            () => void run(),
          ),
      kind === 'delete'
        ? stepLine(
            'ecat.make.stepUnkeep',
            mem,
            { done: 'ecat.make.onRelays', one: 'ecat.make.onRelay1', noop: 'ecat.make.notKept' },
            () => void unkeep(),
          )
        : stepLine(
            'ecat.make.stepKeep',
            mem,
            { done: 'ecat.make.onRelays', one: 'ecat.make.onRelay1', noop: 'ecat.make.already' },
            () => void run(),
          ),
      open
        ? h(
            'div',
            { class: 'emk-done' },
            h(
              'button',
              { class: 'btn', type: 'button', 'data-f': 'open', onclick: open },
              t('ecat.make.openSet'),
            ),
            editing
              ? null
              : h(
                  'button',
                  { class: 'btn', type: 'button', onclick: () => reset() },
                  t('ecat.make.another'),
                ),
          )
        : null,
    );
    preview.draw(draft(), items.items(), env.engine.me());
  }
  changed();
  return {
    bar: () => null,
    body: () => [root],
    start: () => changed(),
    stop() {},
    account: () => reset(),
    visible() {},
    dispose() {
      serial++;
      items.clear();
    },
    newSet() {
      if (editing) reset();
      home.go('create');
    },
    edit(row) {
      if (!home.card.own(row)) return;
      // A set shown only in part cannot be rewritten from here without losing the rest of it.
      if (row.limited || !row.available) return void toast(env.layer, t('ecat.make.partial'));
      reset();
      editing = row;
      identifier = row.identifier;
      address = row.address;
      title.value = row.title;
      about.value = row.description ?? '';
      items.load(row.emojis, row.image);
      home.go('create');
      changed();
    },
  };
}
