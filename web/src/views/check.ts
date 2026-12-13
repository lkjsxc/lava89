// The Check tab (owner Post 245043, utility tab 2): what a NIP-05 name, a Lightning address, a post or a key
// resolves to, said in plain words. One finite engine operation at a time, closed when the tab hides or unmounts;
// an account change drops it and its answer. Only "Ask {domain}" reaches the network (docs/design.md#check-tab).
import type { CheckState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import {
  CHECK_KINDS,
  type CheckKind,
  checkDomain,
  checkQuery,
  checkSubject,
  readCheck,
} from './check-input.ts';
import { checkCard } from './check-result.ts';
import type { CheckSubject } from './check-words.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewDef, ViewEnv } from './view-def.ts';

type Saved = { kind?: CheckKind; text?: string };
// A local answer usually arrives within a frame: show "Looking…" only if it does not, so the card does not flash.
const QUIET_MS = 200;

export function mountCheck(el: HTMLElement, env: ViewEnv): () => void {
  const { engine } = env;
  el.classList.add('pad', 'checkv');
  const saved = loadViewState<Saved>(env.instance);
  let kind: CheckKind = CHECK_KINDS.includes(saved.kind as CheckKind)
    ? (saved.kind as CheckKind)
    : 'name';
  let text = typeof saved.text === 'string' ? saved.text : '';
  let account = engine.me();
  let op: { close(): void } | undefined;
  let serial = 0;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let card: { state: CheckState | 'stopped'; subject: CheckSubject } | undefined;

  const tabs = CHECK_KINDS.map((k) => {
    const tab = hubTab(k, `check.kind.${k}` as Key, () => choose(k));
    tab.title = t(`check.kind.${k}.hint` as Key);
    return tab;
  });
  const field = h('input', {
    class: 'check-field',
    type: 'text',
    value: text,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'go',
    'data-f': 'focus',
    'aria-label': t('check.field'),
    oninput: () => typed(),
    onkeydown: (e: Event) => {
      const key = e as KeyboardEvent;
      if (key.key === 'Enter' && !key.isComposing) e.preventDefault(), run(named());
    },
  });
  const go = h('button', {
    class: 'btn primary check-go',
    type: 'button',
    onclick: () => run(named()),
  });
  const local = h(
    'button',
    { class: 'lnk check-local', type: 'button', onclick: () => run(false) },
    t('check.local'),
  );
  const line = h('span', { class: 'check-line' });
  const note = h('p', { class: 'check-note' }, line, ' ', local);
  const form = h(
    'div',
    { class: 'check-form' },
    hubHeader('check.kinds', tabs),
    h('div', { class: 'check-row' }, field, go),
    note,
  );
  const out = h('div', { class: 'check-out', 'aria-live': 'polite' });
  const body = h('div', { class: 'check-body' });
  el.append(body);

  const named = (): boolean => kind === 'name' || kind === 'lightning';
  const pending = (): boolean =>
    card !== undefined && card.state !== 'stopped' && !card.state.terminal;

  function save(): void {
    const secret = readCheck(text, kind).secret; // a typed secret key is never kept
    saveViewState(env.instance, { kind, text: secret ? '' : text });
  }
  function typed(): void {
    text = field.value;
    const read = readCheck(text, kind);
    if (read.kind && read.kind !== kind) kind = read.kind;
    save();
    drawForm();
  }
  function choose(next: CheckKind): void {
    kind = next;
    save();
    drawForm();
  }
  function drawForm(): void {
    for (const tab of tabs) {
      const on = tab.dataset.section === kind;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    }
    field.placeholder = t(`check.place.${kind}` as Key);
    const read = readCheck(text, kind);
    const domain = checkDomain(text, kind);
    go.textContent =
      named() && !read.secret
        ? domain
          ? t('check.ask', { domain })
          : t('check.ask.server')
        : t('check.go');
    go.title = go.textContent;
    go.disabled = pending() || !checkQuery(text, kind, named());
    local.hidden = !named() || read.secret || read.hex; // absent-by-view: posts and keys are only ever local
    local.disabled = pending() || !checkQuery(text, kind, false);
    note.classList.toggle('warn', read.secret);
    line.textContent = read.secret
      ? t('check.secret')
      : read.hex
        ? t('check.hex')
        : !named()
          ? t('check.local.note')
          : domain
            ? t('check.ask.note', { domain })
            : t('check.ask.note.server');
  }
  function drawOut(): void {
    out.replaceChildren(
      card
        ? checkCard(card.state, card.subject, {
            stop,
            ask: () => run(true),
            profile: (pubkey) => env.open('profile', { pubkey }),
            post: (id) => env.open('thread', { id }),
          })
        : '',
    );
    drawForm();
  }
  function drawBody(): void {
    if (!engine.check)
      return void body.replaceChildren(h('p', { class: 'check-note' }, t('check.unavailable')));
    if (ability(engine) === 'signed-out') {
      const signIn = h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () =>
            env.go ? env.go('account') : env.open('account', undefined, { from: signIn }),
        },
        t('welcome.signIn'),
      );
      return void body.replaceChildren(
        h(
          'div',
          { class: 'check-out' },
          h('p', { class: 'check-note' }, t('check.signedOut')),
          signIn,
        ),
      );
    }
    body.replaceChildren(form, out);
    drawOut();
  }
  function release(): void {
    clearTimeout(quiet);
    quiet = undefined;
    serial++;
    op?.close();
    op = undefined;
  }
  function run(ask: boolean): void {
    const query = checkQuery(text, kind, ask);
    if (!query || !engine.check || !env.visible.get() || pending()) return;
    release();
    const mine = serial;
    const subject: CheckSubject = {
      kind,
      subject: checkSubject(text, kind),
      domain: checkDomain(text, kind),
      asked: query.mode === 'resolve-https',
    };
    const waiting = (): void => {
      card = {
        state: {
          sequence: 0,
          terminal: false,
          observedAtMs: Date.now(),
          outcome: { k: 'pending' },
        },
        subject,
      };
      drawOut();
    };
    card = undefined;
    if (subject.asked) waiting();
    else quiet = setTimeout(() => mine === serial && waiting(), QUIET_MS);
    op = engine.check.start(query, (state) => {
      if (mine !== serial) return;
      if (state.terminal) {
        clearTimeout(quiet);
        quiet = undefined;
        op = undefined;
      }
      if (!state.terminal && !subject.asked && !card) return; // "Looking…" waits for its quiet moment
      card = { state, subject };
      drawOut();
    });
    drawForm();
  }
  function stop(): void {
    if (!pending() && !quiet) return;
    const subject = card?.subject;
    release();
    card = subject ? { state: 'stopped', subject } : undefined;
    drawOut();
  }

  drawBody();
  const offVisible = env.visible.subscribe((visible) => {
    if (!visible && (op || quiet)) stop(); // hidden work is closed, never replayed on return
  });
  const offAccount = engine.accounts.subscribe(() => {
    const now = engine.me();
    if (now === account) return;
    account = now; // another reader's answer is not this reader's: drop it with its operation
    release();
    card = undefined;
    drawBody();
  });
  return () => {
    release();
    offVisible();
    offAccount();
  };
}

// Not shareable: a check is the reader's own question, and its answer is never stored.
export const checkView: ViewDef = {
  id: 'check',
  share: 'unsupported',
  title: 'view.check',
  hint: 'view.check.hint',
  launch: true,
  aliases:
    'check verify nip05 nip-05 lightning address lnurl lud16 zap npub nprofile note nevent naddr event key 確認 検証 チェック 調べる ライトニング 名前',
  mount: mountCheck,
};
