import type { Author, ZapQuote, ZapTarget } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { kv } from '../shared/storage.ts';
import { ability } from './can.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import type { ZapDraft } from './zap-draft.ts';
import { createZapEcash } from './zap-ecash.ts';
import { zapAuthor, zapRecipient, zapSats } from './zap-receipts.ts';

const PRESETS = [21, 100, 500, 1000, 5000, 10000];
const AMOUNT_KEY = 'zap-amount';
const validAmount = (sats: number): boolean =>
  sats > 0 && Number.isSafeInteger(sats) && Number.isSafeInteger(sats * 1000);
const utf8 = new TextEncoder();
function cutComment(text: string, allowed: number): string {
  let result = '';
  let bytes = 0;
  for (const character of [...text].slice(0, allowed)) {
    bytes += utf8.encode(character).length;
    if (bytes > 4096) break;
    result += character;
  }
  return result;
}

export function createZapForm(
  env: ViewEnv,
  target: ZapTarget,
  author: Author,
  address: string | undefined,
  note: HTMLElement,
  submit: () => void,
  draft: ZapDraft,
  changed: (amount: number | null, comment: string) => void,
  name: (author: Author) => void,
  ecashMode: (selected: boolean) => void,
  ecashDone: (amount: number, id: string, comment: string) => void,
) {
  const { engine } = env;
  const zaps = engine.zaps;
  const previous = Number(kv.get(AMOUNT_KEY));
  let sats =
    draft.amount === null ? NaN : (draft.amount ?? (validAmount(previous) ? previous : 100));
  let selected: ZapQuote | undefined;
  let actionFailure: string | undefined;
  let commentLimit = 0;
  let wasEcash = false;
  let quoteRequest: { close(): void } | undefined;
  let quoteTimer: ReturnType<typeof setTimeout>;
  const head = h('div', null, zapRecipient(env, author, address));
  const split = h('div', { class: 'zap-split muted', hidden: true });
  const chips = PRESETS.map((amount) =>
    h(
      'button',
      {
        type: 'button',
        class: 'btn',
        'aria-pressed': sats === amount,
        'aria-label': t('zap.sats', { amount: zapSats(amount * 1000) }),
        onclick: () => {
          custom.value = '';
          changeAmount(amount);
        },
      },
      amount >= 1000 ? `${amount / 1000}k` : amount,
    ),
  );
  const custom = h('input', {
    class: 'zap-amount',
    type: 'number',
    inputmode: 'numeric',
    min: 1,
    step: 1,
    'aria-label': t('zap.amount'),
    placeholder: t('zap.other'),
    value: !validAmount(sats) || PRESETS.includes(sats) ? '' : sats,
    oninput: () => changeAmount(custom.valueAsNumber, 250),
  });
  const comment = h('input', {
    class: 'zap-comment',
    type: 'text',
    'aria-label': t('zap.comment'),
    placeholder: t('zap.comment'),
    value: draft.comment ?? '',
    hidden: true,
    oninput: () => {
      comment.value = cutComment(comment.value, ecash.selected() ? 4096 : commentLimit);
      changed(validAmount(sats) ? sats : null, comment.value);
    },
  });
  const primary = h('button', { type: 'submit', class: 'btn', disabled: true });
  const ecash = createZapEcash(env, target, author, modeChanged, ecashDone);
  const form = h(
    'form',
    {
      class: 'zap-form',
      onsubmit: (e) => {
        e.preventDefault();
        if (ecash.selected()) ecash.submit(sats, comment.value);
        else submit();
      },
    },
    ecash.controls,
    h('div', { class: 'zap-amounts' }, chips, custom),
    ecash.balance,
    comment,
    ecash.recovery,
    primary,
  );
  function changeAmount(next: number, delay = 0): void {
    actionFailure = undefined;
    ecash.clearFailure();
    sats = next;
    changed(validAmount(next) ? next : null, comment.value);
    selected = undefined;
    quoteRequest?.close();
    clearTimeout(quoteTimer);
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(PRESETS[i] === sats)));
    drawForm();
    if (!ecash.selected() && validAmount(sats)) {
      if (delay) quoteTimer = setTimeout(() => readQuote(), delay);
      else readQuote();
    }
  }

  function readQuote(retry = false): void {
    if (ecash.selected()) return;
    actionFailure = undefined;
    selected = undefined;
    drawForm();
    quoteRequest?.close();
    quoteRequest = zaps?.quote(
      { target, amountMsat: sats * 1000, ...(retry ? { retry } : {}) },
      (quote) => {
        if (ecash.selected()) return;
        selected = quote;
        const recipient = quote.recipients.find((row) => row.pubkey === author.pubkey);
        const face = zapAuthor(author.pubkey, recipient?.author ?? author);
        name(face);
        head.replaceChildren(zapRecipient(env, face, recipient?.address ?? address));
        split.hidden = quote.recipients.length < 2;
        split.textContent = split.hidden
          ? ''
          : t('zap.split', {
              shares: quote.recipients
                .map((row) =>
                  t('zap.share', {
                    name: plainName(zapAuthor(row.pubkey, row.author)),
                    amount: zapSats(row.amountMsat ?? 0),
                  }),
                )
                .join(t('list.sep')),
            });
        commentLimit = quote.recipients.length
          ? Math.min(...quote.recipients.map((row) => row.commentAllowed ?? 0))
          : 0;
        comment.hidden = commentLimit === 0;
        if (quote.phase === 'ready') {
          const value = cutComment(comment.value, commentLimit);
          if (value !== comment.value) {
            comment.value = value;
            changed(validAmount(sats) ? sats : null, value);
          }
        }
        drawForm();
      },
    );
  }

  function modeChanged(): void {
    const mode = ecash.selected();
    ecashMode(mode);
    if (mode !== wasEcash) {
      wasEcash = mode;
      clearTimeout(quoteTimer);
      quoteRequest?.close();
      quoteRequest = undefined;
      if (mode) {
        split.hidden = true;
        comment.hidden = false;
      } else if (validAmount(sats)) {
        readQuote();
      }
    }
    drawForm();
  }

  function drawForm(): void {
    if (ecash.draw(sats, primary, note)) {
      comment.hidden = false;
      comment.disabled = ecash.busy;
      custom.disabled = ecash.busy;
      chips.forEach((chip) => {
        chip.disabled = ecash.busy;
      });
      return;
    }
    primary.hidden = false;
    comment.disabled = custom.disabled = false;
    chips.forEach((chip) => {
      chip.disabled = false;
    });
    const can = ability(engine) === 'ok';
    const valid = validAmount(sats);
    const enabled = can && valid && selected?.phase === 'ready';
    primary.disabled = !enabled;
    primary.classList.toggle('primary', enabled);
    primary.textContent = valid ? t('zap.send', { amount: zapSats(sats * 1000) }) : t('act.zap');
    const error = selected?.error;
    if (!can) note.textContent = t('zap.signIn');
    else if (!zaps) note.textContent = t('zap.unsupported');
    else if (!valid) note.textContent = t('zap.badAmount');
    else if (selected?.phase === 'ready') note.textContent = actionFailure ?? '';
    else if (!selected || selected.phase === 'loading') note.textContent = t('zap.lookup');
    else if (
      error === 'no-address' ||
      (selected.recipients.length > 0 &&
        selected.recipients.some((row) => row.phase === 'unsupported' && !row.hasLightning))
    )
      note.textContent = t('zap.noAddress');
    else if (
      error === 'amount-refused' ||
      (error === 'rejected' &&
        selected.recipients.some(
          ({ amountMsat, minMsat, maxMsat }) =>
            amountMsat !== null &&
            ((minMsat !== null && amountMsat < minMsat) ||
              (maxMsat !== null && amountMsat > maxMsat)),
        ))
    )
      note.textContent = t('zap.badAmount');
    else if (selected.phase === 'unsupported') note.textContent = t('zap.unsupported');
    else
      replaceChildren(
        note,
        t(
          error === 'offline' || !navigator.onLine
            ? 'error.offline'
            : error === 'network'
              ? 'error.zap-endpoint-unreachable'
              : 'zap.lookupFailed',
        ),
        ' ',
        h(
          'button',
          { type: 'button', class: 'lnk', onclick: () => readQuote(true) },
          t('compose.retry'),
        ),
      );
  }

  if (draft.amount === undefined) changed(sats, comment.value);
  return {
    form,
    head,
    split,
    primary,
    amount: () => sats,
    remember: () => kv.set(AMOUNT_KEY, sats),
    finishEcash(amount: number) {
      kv.set(AMOUNT_KEY, amount);
      ecash.pause();
    },
    comment: () => comment.value,
    start: () => {
      ecash.start();
      if (validAmount(sats) && !ecash.selected()) readQuote();
      else drawForm();
    },
    followWallet: ecash.start,
    reset() {
      ecash.reset();
      wasEcash = false;
      ecashMode(false);
    },
    draw: modeChanged,
    fail(text: string) {
      actionFailure = text;
      drawForm();
    },
    pause() {
      clearTimeout(quoteTimer);
      quoteRequest?.close();
      ecash.pause();
    },
  };
}
