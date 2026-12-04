// One visible publication status per engine. Account changes never redirect a pending edit or Undo.
import { hasActionWindows } from '../engine/action-window-types.ts';
import type { Engine } from '../engine/client.ts';
import type { Delivery, EmojiChange, Failure } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createSignal } from '../shared/signal.ts';
import { able, failureText } from './can.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type EmojiEnv = Pick<ViewEnv, 'engine' | 'layer' | 'open'>;
type Status = {
  account: string;
  phase: 'idle' | 'signing' | 'sending' | 'saved' | 'failed';
  n: number;
  error?: Failure;
  retry?: () => void;
};
// Refused input needs a changed choice, not another publication attempt.
const localRefusals = new Set<Failure['code']>([
  'emoji-duplicate',
  'invalid-emoji',
  'invalid-emoji-set',
  'too-large',
  'list-edit-pending',
  'read-only',
  'signed-out',
]);
const states = new WeakMap<Engine, ReturnType<typeof createState>>();
const createState = () => ({
  status: createSignal<Status>({ account: '', phase: 'idle', n: 0 }),
  serial: 0,
  delivery: undefined as AbortController | undefined,
});
export function emojiEditState(engine: Engine) {
  let state = states.get(engine);
  if (!state) states.set(engine, (state = createState()));
  return state;
}
const reason = (error: Failure | undefined): string =>
  error?.code === 'stale-list'
    ? t('emoji.changed')
    : error?.code === 'list-edit-pending'
      ? t('emoji.pending')
      : error?.code === 'not-found'
        ? t('emoji.unloaded')
        : failureText(error);

export async function editEmoji(
  env: EmojiEnv,
  change: EmojiChange,
  on: boolean,
  saved?: () => void,
): Promise<boolean> {
  if (!able(env)) return false;
  const account = env.engine.me();
  if (!on && hasActionWindows(env.engine)) {
    const result = await env.engine.act({ a: 'emoji.edit', as: account, change, on });
    if (!result.ok && !result.windowManaged) toast(env.layer, reason(result.error));
    return result.ok;
  }
  const state = emojiEditState(env.engine);
  const previous = state.status.get();
  if (previous.account === account && ['signing', 'sending'].includes(previous.phase)) return false;
  let notified = false;
  const publish = async (retryId?: string): Promise<boolean> => {
    if (env.engine.me() !== account || !able(env)) return false;
    state.delivery?.abort();
    const delivery = (state.delivery = new AbortController());
    const serial = ++state.serial;
    let id = retryId;
    let n = 0;
    let settled = false;
    const live = (): boolean => serial === state.serial && !delivery.signal.aborted;
    const show = (phase: Status['phase'], error?: Failure): void => {
      if (!live()) return;
      if (phase === 'saved' && !notified) {
        notified = true;
        saved?.();
      }
      state.status.set({
        account,
        phase,
        n,
        error,
        ...(phase === 'failed' && (!error || !localRefusals.has(error.code))
          ? { retry: () => void publish(id) }
          : {}),
      });
    };
    const accepted = (relays: readonly Delivery[]): void => {
      if (!live()) return;
      n = relays.filter((relay) => relay.state === 'ok').length;
      if (n) show('saved');
      else if (!settled) show('sending');
    };
    show(retryId ? 'sending' : 'signing');
    try {
      const result = await env.engine.act(
        retryId
          ? { a: 'emoji.retry', as: account, id: retryId }
          : { a: 'emoji.edit', as: account, change, on },
        {
          deliverySignal: delivery.signal,
          signed: (signed) => {
            id = signed;
            show('sending');
          },
          delivery: accepted,
        },
      );
      settled = true;
      id = result.error?.code === 'stale-list' ? undefined : (result.id ?? id);
      if (result.delivery) n = result.delivery.filter((relay) => relay.state === 'ok').length;
      if (result.ok && n > 0) show('saved');
      else show('failed', result.error ?? { code: 'relay-unreachable' });
      return result.ok && n > 0;
    } catch {
      settled = true;
      show('failed', { code: 'internal' });
      return false;
    }
  };
  return publish();
}

/** Both Settings and the collecting popover show the same action's truthful state. */
export function emojiStatus(env: EmojiEnv) {
  const line = h('div', { class: 'semoji-status muted', role: 'status', 'aria-live': 'polite' });
  const draw = (): void => {
    const value = emojiEditState(env.engine).status.get();
    const shown = value.account === env.engine.me() && value.phase !== 'idle';
    line.hidden = !shown;
    if (!shown) return;
    line.classList.toggle('error', value.phase === 'failed');
    const text =
      value.phase === 'failed'
        ? reason(value.error)
        : value.phase === 'saved'
          ? t('emoji.saved', { n: value.n })
          : t(value.phase === 'signing' ? 'emoji.signing' : 'emoji.sending');
    replaceChildren(
      line,
      h('span', null, text),
      value.retry
        ? h('button', { class: 'lnk', type: 'button', onclick: value.retry }, t('compose.retry'))
        : null,
    );
  };
  const off = emojiEditState(env.engine).status.subscribe(draw);
  const accountOff = env.engine.accounts.subscribe(draw);
  draw();
  return {
    el: line,
    dispose: () => {
      off();
      accountOff();
    },
  };
}
