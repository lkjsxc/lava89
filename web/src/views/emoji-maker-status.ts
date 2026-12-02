// What one write of the Create part has reached. Publishing a set and adding it to the reader's emoji are two
// separate signed events that can succeed or fail apart, so each has its own line; "on N relays" needs acceptances.
import type { ActResult, ActWatch } from '../engine/client.ts';
import type { Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { failureText } from './can.ts';

export type Step = {
  phase: 'idle' | 'waiting' | 'signing' | 'sending' | 'done' | 'noop' | 'failed';
  n: number;
  error?: Failure;
};
export const idle = (): Step => ({ phase: 'idle', n: 0 });
export const busy = (s: Step): boolean => ['waiting', 'signing', 'sending'].includes(s.phase);

/** A watch that moves `step` along as the engine signs and relays accept; `changed` redraws. */
export function track(step: Step, live: () => boolean, changed: () => void): ActWatch {
  return {
    signed: () => void (live() && ((step.phase = 'sending'), changed())),
    delivery: (relays) => {
      if (!live()) return;
      step.n = relays.filter((r) => r.state === 'ok').length;
      if (step.n && step.phase !== 'done') step.phase = 'sending';
      changed();
    },
  };
}
/** Settles `step` from an action result. An accepted no-op (already in the list) carries no delivery. */
export function settle(step: Step, result: ActResult | undefined): void {
  if (!result) return void (step.phase = 'idle');
  const n = result.delivery ? result.delivery.filter((r) => r.state === 'ok').length : step.n;
  step.n = n;
  if (result.ok && !result.delivery && n === 0) step.phase = 'noop';
  else if (result.ok && n > 0) step.phase = 'done';
  else {
    step.phase = 'failed';
    step.error = result.error ?? { code: 'relay-unreachable' };
  }
}

/** One labelled status line ("Set: Sending…"), with a Retry when the step failed and can be retried. */
export function stepLine(
  label: Key,
  step: Step,
  words: { done: Key; noop?: Key; one?: Key },
  retry?: () => void,
): HTMLElement | null {
  if (step.phase === 'idle') return null;
  const text =
    step.phase === 'failed'
      ? failureText(step.error)
      : step.phase === 'done'
        ? t(step.n === 1 && words.one ? words.one : words.done, { n: step.n })
        : step.phase === 'noop'
          ? t(words.noop ?? words.done, { n: step.n })
          : step.phase === 'waiting'
            ? t('ecat.make.waiting')
            : t(step.phase === 'signing' ? 'emoji.signing' : 'emoji.sending');
  return h(
    'div',
    {
      class: step.phase === 'failed' ? 'emk-step error' : 'emk-step',
      role: 'status',
      'data-step': label,
    },
    h('b', null, t(label)),
    h('span', null, text),
    step.phase === 'failed' && retry
      ? h(
          'button',
          { class: 'lnk', type: 'button', 'data-f': 'retry', onclick: retry },
          t('compose.retry'),
        )
      : null,
  );
}
