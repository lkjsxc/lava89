// The Check tab's answer card: what was checked, one sentence saying what that means, then the facts behind it.
// Relay lines are positive, retained observations only, and say so under the list (docs/design.md#check-tab).
import type { CheckState, EventEvidence, NameEvidence, PayEvidence } from '../engine/protocol.ts';
import { clockOf, dayOf, fullTime } from '../shared/format.ts';
import { type Child, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { noteRef } from '../shared/note-id.ts';
import { type CheckSubject, checkVerdict, kindText } from './check-words.ts';
import { zapSats } from './zap-receipts.ts';

export type CheckCardActions = {
  readonly stop: () => void;
  readonly ask: () => void;
  readonly profile: (pubkey: string) => void;
  readonly post: (id: string) => void;
};

type Fact = readonly [label: string, value: Child];

const keyText = (hex: string): HTMLElement => {
  const npub = noteRef(hex, 'npub') ?? hex;
  return h('span', { class: 'check-key', title: npub }, npub);
};

// Today's times are the clock alone; an older one (a post signed last week) carries its date.
const timeText = (ms: number): HTMLElement =>
  h(
    'time',
    { datetime: new Date(ms).toISOString(), title: fullTime(ms) },
    dayOf(ms) === dayOf(Date.now()) ? clockOf(ms) : `${dayOf(ms)} ${clockOf(ms)}`,
  );

function facts(rows: readonly Fact[]): HTMLElement {
  return h(
    'dl',
    { class: 'check-facts' },
    rows.map(([label, value]) =>
      h('div', { class: 'check-fact' }, h('dt', null, label), h('dd', null, value)),
    ),
  );
}

const yesNo = (value: 'yes' | 'no' | 'unknown'): string =>
  t(value === 'yes' ? 'check.v.yes' : value === 'no' ? 'check.v.no' : 'check.v.unknown');

function source(status: { readonly k: string }, s: CheckSubject): Fact | undefined {
  if (status.k === 'fresh') return [t('check.f.source'), t('check.v.fresh', { domain: s.domain })];
  if (status.k === 'cached-unaged') return [t('check.f.source'), t('check.v.cached')];
  return undefined;
}

function nameFacts(b: NameEvidence, s: CheckSubject): Fact[] {
  if (!b.mapping) return [];
  const claim =
    b.claim === 'matches-current-profile'
      ? t('check.claim.match', { name: s.subject })
      : b.claim === 'mismatch'
        ? t('check.claim.mismatch')
        : t(b.claim === 'unavailable' ? 'check.claim.unavailable' : 'check.claim.notRequested');
  const from = source(b.status, s);
  return [
    [t('check.f.key'), keyText(b.mapping)],
    [t('check.f.profile'), claim],
    ...(from ? [from] : []),
  ];
}

function payFacts(p: PayEvidence, s: CheckSubject): Fact[] {
  if (p.status.k === 'failure' || p.status.k === 'unavailable') return [];
  const rows: Fact[] = [
    [t('check.f.pay'), yesNo(p.pay)],
    [t('check.f.zap'), yesNo(p.zap)],
  ];
  if (p.minMsat !== null && p.maxMsat !== null)
    rows.push([
      t('check.f.range'),
      t('check.v.range', {
        min: t('zap.sats', { amount: zapSats(p.minMsat) }),
        max: t('zap.sats', { amount: zapSats(p.maxMsat) }),
      }),
    ]);
  if (p.nostrPubkey) rows.push([t('check.f.signer'), keyText(p.nostrPubkey)]);
  const from = source(p.status, s);
  if (from) rows.push(from);
  return rows;
}

function eventFacts(e: EventEvidence): { rows: Fact[]; note: HTMLElement | null } {
  const rows: Fact[] = [];
  if (e.event) {
    rows.push([t('check.f.kind'), kindText(e.event.kind)]);
    rows.push([t('check.f.author'), keyText(e.event.pubkey)]);
    rows.push([t('check.f.created'), timeText(e.event.createdAt * 1000)]);
  }
  if (e.availability !== 'held') return { rows, note: null };
  const relays = e.observations.length
    ? h(
        'ul',
        { class: 'check-relays' },
        e.observations.map((o) => h('li', { title: o.relay }, o.relay)),
      )
    : t('check.v.none');
  rows.push([t('check.f.relays'), relays]);
  return { rows, note: h('p', { class: 'check-note' }, t('check.relays.note')) };
}

function actions(state: CheckState, s: CheckSubject, act: CheckCardActions): HTMLElement | null {
  const o = state.outcome;
  const buttons: HTMLElement[] = [];
  const button = (label: string, run: () => void, primary = false): HTMLElement =>
    h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', onclick: run }, label);
  const unavailable =
    (o.k === 'nip05' &&
      (o.binding.status.k === 'unavailable' || o.binding.status.k === 'cached-unaged')) ||
    (o.k === 'lightning' && o.pay.status.k === 'unavailable');
  if (unavailable && !s.asked && s.domain)
    buttons.push(button(t('check.ask', { domain: s.domain }), act.ask));
  if (o.k === 'nip05' && o.binding.mapping) {
    const key = o.binding.mapping;
    buttons.push(button(t('check.openProfile'), () => act.profile(key)));
  }
  if (o.k === 'reference') {
    const event = o.evidence.event;
    const held = o.evidence.availability === 'held';
    if (held && event && event.kind !== 0)
      buttons.push(button(t('check.openPost'), () => act.post(event.id)));
    const person = o.reference.k === 'event' ? event?.pubkey : o.reference.pubkey;
    if (person) buttons.push(button(t('check.openProfile'), () => act.profile(person)));
  }
  return buttons.length ? h('div', { class: 'check-actions' }, buttons) : null;
}

/** The card for one check: pending (with Stop), stopped, or a finished answer. */
export function checkCard(
  state: CheckState | 'stopped',
  s: CheckSubject,
  act: CheckCardActions,
): HTMLElement {
  const subject = h('div', { class: 'check-subject', title: s.subject }, s.subject);
  if (state === 'stopped')
    return h(
      'section',
      { class: 'check-card' },
      subject,
      h('p', { class: 'check-verdict' }, t('check.stopped')),
    );
  const verdict = checkVerdict(state, s);
  const mark = verdict.tone === 'plain' ? null : icon(verdict.tone === 'good' ? 'check' : 'warn');
  const head = h(
    'p',
    { class: `check-verdict ${verdict.tone}` },
    mark,
    h('span', null, verdict.text),
    state.terminal
      ? null
      : h(
          'button',
          { class: 'lnk check-stop', type: 'button', onclick: act.stop },
          t('check.stop'),
        ),
  );
  if (!state.terminal)
    return h('section', { class: 'check-card pending', 'aria-busy': 'true' }, subject, head);
  const o = state.outcome;
  let rows: Fact[] = [];
  let note: HTMLElement | null = null;
  if (o.k === 'nip05') rows = nameFacts(o.binding, s);
  else if (o.k === 'lightning') rows = payFacts(o.pay, s);
  else if (o.k === 'reference') ({ rows, note } = eventFacts(o.evidence));
  rows.push([t('check.f.checked'), timeText(state.observedAtMs)]);
  return h(
    'section',
    { class: 'check-card' },
    subject,
    head,
    facts(rows),
    note,
    actions(state, s, act),
  );
}
