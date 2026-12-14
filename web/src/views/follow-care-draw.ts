// What Follow care draws from one read (docs/design.md#follow-care). Each source keeps its own words: this device's
// list, each relay's copy or what happened to it, and the coverage of the ask. No colour but the button's.
import { hostOf } from '../shared/address.ts';
import { clockOf, dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import {
  type CareList,
  type CareRead,
  type CareRelay,
  candidates,
  compare,
  deviceList,
  finished,
  newerCopy,
  notIn,
  skipped,
} from './follow-care-model.ts';
import type { CarePeople } from './follow-care-people.ts';
import type { ViewEnv } from './view-def.ts';

const counted = (one: Key, many: Key, count: number, vars: Record<string, string> = {}): string =>
  count === 1 ? t(one, vars) : t(many, { ...vars, count: count.toLocaleString() });
const line = (cls: string, text: string, title?: string): HTMLElement =>
  h('p', { class: cls, title: title ?? null }, text);
const button = (cls: string, word: Key, onclick: () => void, f: string): HTMLElement =>
  h('button', { class: cls, type: 'button', 'data-f': f, onclick }, t(word));

function listText(list: CareList, clock: boolean): string {
  const when = dayOf(list.createdAtS * 1000) + (clock ? ` ${clockOf(list.createdAtS * 1000)}` : '');
  if (!list.distinctMembers) return t('fc.list.empty', { when });
  return counted('fc.list.one', 'fc.list', list.distinctMembers, { when });
}

const GO = new WeakMap<HTMLElement, HTMLButtonElement>();

export type DeviceState = {
  readonly read: CareRead | undefined;
  readonly notice: Key | undefined;
  readonly unavailable: boolean;
  readonly elsewhere: boolean;
  readonly asking: boolean;
  readonly ask: () => void;
  readonly stop: () => void;
  readonly take: () => void;
};

export function drawDevice(el: HTMLElement, env: ViewEnv, s: DeviceState): void {
  if (!env.engine.me()) {
    const signIn = (): void =>
      env.go ? env.go('account', 'extension') : env.open('account', undefined, { from: el });
    el.replaceChildren(
      line('fc-say', t('fc.signedOut')),
      button('btn primary', 'welcome.signIn', signIn, 'fc-signin'),
    );
    return;
  }
  if (s.unavailable) return void el.replaceChildren(line('fc-say', t('fc.unavailable')));
  if (s.elsewhere)
    return void el.replaceChildren(
      line('fc-say', t('fc.elsewhere')),
      button('btn', 'fc.readHere', s.take, 'fc-here'),
    );
  const read = s.read;
  const base = read?.base;
  const device = read?.device;
  const parts: HTMLElement[] = [h('div', { class: 'fc-label' }, t('fc.device'))];
  if (!base) parts.push(line('fc-value muted', t(read ? 'fc.reading' : 'fc.failed')));
  else if (base.kind === 'notRetained') parts.push(line('fc-value', t('fc.none')));
  else if (base.kind === 'rejected')
    parts.push(line('fc-value', t('fc.rejected')), line('fc-note', t(`fc.reason.${base.reason}`)));
  else if (device) {
    parts.push(line('fc-value', listText(device, true)));
    if (device.redacted) parts.push(line('fc-note', t('fc.redacted')));
  } else parts.push(line('fc-value muted', t('fc.reading')));
  const done = !!read?.probe && finished(read);
  // One button for Ask, Stop and Ask again, so a keyboard press keeps its focus through the redraws.
  const go = GO.get(el) ?? h('button', { class: 'btn', type: 'button' });
  GO.set(el, go);
  // Filled only before the first answer: after it, the Follow buttons below are what to press.
  go.className = s.asking || done ? 'btn fc-go' : 'btn primary fc-go';
  go.dataset.f = s.asking ? 'fc-stop' : 'fc-ask';
  go.textContent = t(s.asking ? 'fc.stop' : done ? 'fc.again' : 'fc.ask');
  go.onclick = s.asking ? s.stop : s.ask;
  const planned = read?.progress?.selectedRelays ?? 0;
  const note = s.asking
    ? counted('fc.asking.one', 'fc.asking', planned)
    : s.notice
      ? t(s.notice)
      : t('fc.ask.note');
  parts.push(
    h('div', { class: 'fc-act' }, go, line(`fc-note${s.notice && !s.asking ? ' said' : ''}`, note)),
  );
  el.replaceChildren(...parts);
}

function relayWords(relay: CareRelay, device: CareList | undefined): [string, string] {
  const list = relay.list;
  const status = relay.status;
  const reason = status.kind === 'partial' ? t(`fc.reason.${status.reason}`) : '';
  if (!list) return [reason || t(`fc.status.${status.kind as 'queued'}`), ''];
  if (!list.complete) return [t('fc.status.verifying'), ''];
  const kind = device ? compare(device, list) : undefined;
  const what = kind ? t(`fc.${kind}`) : listText(list, false);
  const detail: string[] = [];
  if (kind && kind !== 'same') detail.push(listText(list, false));
  const missing = device && kind !== 'same' ? notIn(list, device) : 0;
  if (missing) detail.push(t('fc.notIn', { count: missing.toLocaleString() }));
  if (reason) detail.push(reason);
  return [what, detail.join(' · ')];
}

export function drawRelays(el: HTMLElement, read: CareRead | undefined): void {
  if (!read?.probe || !read.progress) return void el.replaceChildren();
  const device = deviceList(read);
  const rows = [...read.relays.values()].map((relay) => {
    const [what, detail] = relayWords(relay, device);
    return h(
      'li',
      { class: 'fc-relay' },
      h('span', { class: 'fc-host', title: relay.url }, hostOf(relay.url)),
      h('span', { class: 'fc-what' }, what),
      detail ? h('span', { class: 'fc-detail' }, detail) : null,
    );
  });
  const p = read.progress;
  const s = skipped(p);
  const total = p.eligibleRelays + s.offline + s.blocked + s.disabled;
  const asked = p.sentFilters;
  const not = (['offline', 'blocked', 'disabled', 'omitted'] as const)
    .filter((k) => s[k] > 0)
    .map((k) => t(`fc.skip.${k}`, { count: s[k].toLocaleString() }));
  const said = [
    !p.selectedRelays ? t('fc.noRelay') : finished(read) ? t('fc.asked', { asked, total }) : '',
    not.length ? t('fc.notAsked', { list: not.join(t('fc.and')) }) : '',
    t('fc.others'),
  ];
  // Relays outside the reader's list (other people's outbox relays the engine holds open) are not the reader's
  // relays and can number dozens: they stay out of the sentence and are named in its tooltip only.
  const outside = s.unconfigured ? t('fc.skip.unconfigured', { count: s.unconfigured }) : '';
  el.replaceChildren(
    h('h3', { class: 'fc-head' }, t('fc.relays', { clock: clockOf(read.asOfMs ?? Date.now()) })),
    ...(rows.length ? [h('ul', { class: 'fc-list' }, ...rows)] : []),
    // Japanese sentences end in 。 and take no space between them.
    line('fc-note', said.filter(Boolean).join(getLang() === 'ja' ? '' : ' '), outside || undefined),
  );
}

export function drawLost(el: HTMLElement, read: CareRead | undefined, people: CarePeople): void {
  const outcome = read?.outcome?.kind;
  if (!read?.probe || !finished(read) || outcome === 'failed' || outcome === 'cancelled') {
    people.show([]);
    return void el.replaceChildren();
  }
  const copies = [...read.relays.values()].some((r) => r.list?.complete);
  if (!deviceList(read)) {
    people.show([]);
    el.replaceChildren(copies ? line('fc-note', t('fc.lost.noBase')) : '');
    return;
  }
  // A newer copy would be overwritten by any Follow from here: say so and offer no one.
  if (newerCopy(read)) {
    people.show([]);
    return void el.replaceChildren(line('fc-say', t('fc.lost.newer')));
  }
  const found = candidates(read);
  people.show(found);
  if (!copies) return void el.replaceChildren();
  if (!found.length) return void el.replaceChildren(line('fc-say', t('fc.lost.none')));
  el.replaceChildren(
    h('h3', { class: 'fc-head' }, t('fc.lost', { count: found.length.toLocaleString() })),
    line('fc-note', t('fc.lost.note')),
    people.el,
  );
}
