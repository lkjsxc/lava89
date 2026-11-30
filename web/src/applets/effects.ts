import { appletStorage } from '../engine/applet-files.ts';
import type { ViewEnv } from '../views/registry.ts';
import { asObject, type WireObject } from './abi.ts';
import { confirmAppletPost, type Publication } from './confirm.ts';
import { hexId, queryEvents } from './reads.ts';

type Send = (message: WireObject) => void;
type Answer = { ok: boolean; value?: unknown; error?: string };
const invalid = { ok: false, error: 'invalid-effect' };
const cancelled = { ok: false, error: 'cancelled' };
const encoder = new TextEncoder();

function publication(value: unknown): Publication | undefined {
  const event = asObject(value);
  if (!event) return;
  const { kind, tags, content } = event;
  const list = tags ?? [];
  if (
    typeof kind !== 'number' ||
    !Number.isInteger(kind) ||
    kind < 0 ||
    kind > 65535 ||
    typeof content !== 'string' ||
    encoder.encode(content).length > 65536 ||
    !Array.isArray(list) ||
    list.length > 1000 ||
    !list.every(
      (tag) =>
        Array.isArray(tag) &&
        tag.length > 0 &&
        tag.length <= 32 &&
        tag.every((field) => typeof field === 'string'),
    )
  )
    return;
  return { kind, content, tags: list };
}

function navigate(env: ViewEnv, value: unknown): boolean {
  const target = asObject(value);
  if (!target) return false;
  if (target.type === 'note' && hexId(target.id)) env.open('thread', { id: target.id });
  else if (target.type === 'profile' && hexId(target.pubkey))
    env.open('profile', { pubkey: target.pubkey });
  else if (
    target.type === 'hashtag' &&
    typeof target.tag === 'string' &&
    /^[^#\s]{1,64}$/u.test(target.tag)
  )
    env.open('hashtag', { tag: target.tag, title: `#${target.tag}` });
  else if (target.type === 'url' && typeof target.url === 'string' && URL.canParse(target.url)) {
    const url = new URL(target.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    globalThis.open(url.href, '_blank', 'noopener,noreferrer');
  } else return false;
  return true;
}

export function createAppletEffects(env: ViewEnv, id: string, name: string, send: Send) {
  // Bound by four finite reads and one unsettled publication.
  const reads = new Map<number, () => void>();
  let publishing = false;
  let closeConfirm: (() => void) | undefined;
  let visible = false;
  let disposed = false;
  let interval = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = (): void => {
    clearInterval(timer);
    if (visible && interval) timer = setInterval(() => send({ tick: Date.now() }), interval);
  };
  const stopReads = (): void => {
    for (const release of reads.values()) release();
    reads.clear();
  };
  const result = (req: number, answer: Answer): void => {
    if (!disposed) send({ result: { req, ...answer } });
  };
  return {
    run(effects: unknown[], gesture: boolean): void {
      for (const value of effects) {
        const effect = asObject(value);
        const req = effect?.req;
        if (
          !effect ||
          typeof req !== 'number' ||
          !Number.isInteger(req) ||
          req < 0 ||
          req > 0xffffffff
        )
          continue;
        if (effect.type === 'store_get' || effect.type === 'store_set') {
          const { key, value } = effect;
          if (
            typeof key !== 'string' ||
            !key ||
            key.length > 128 ||
            (effect.type === 'store_set' && !Object.hasOwn(effect, 'value'))
          ) {
            result(req, invalid);
          } else {
            void appletStorage(id, key, effect.type === 'store_set' ? value : undefined)
              .then((answer) => result(req, answer))
              .catch(() => result(req, { ok: false, error: 'storage-unavailable' }));
          }
        } else if (effect.type === 'tick') {
          const every = effect.every_ms;
          if (
            typeof every !== 'number' ||
            !Number.isInteger(every) ||
            (every !== 0 && (every < 1000 || every > 0x7fffffff))
          ) {
            result(req, invalid);
          } else {
            if (interval !== every) {
              interval = every;
              tick();
            }
            result(req, { ok: true });
          }
        } else if (!visible) {
          result(req, cancelled);
        } else if (effect.type === 'query') {
          const filter = asObject(effect.filter);
          const relays = effect.relays ?? [];
          if (
            !filter ||
            !Array.isArray(relays) ||
            relays.length > 8 ||
            !relays.every((relay) => typeof relay === 'string') ||
            reads.size >= 4 ||
            reads.has(req)
          ) {
            result(req, invalid);
            continue;
          }
          reads.set(
            req,
            queryEvents(env, filter, relays, (answer) => {
              reads.delete(req);
              result(req, answer);
            }),
          );
        } else if (effect.type === 'publish') {
          const event = publication(effect.event);
          if (!event || !gesture || publishing) {
            result(req, { ok: false, error: event ? 'not-allowed' : invalid.error });
            continue;
          }
          gesture = false;
          publishing = true;
          closeConfirm = confirmAppletPost(env, name, event, (answer) => {
            publishing = false;
            closeConfirm = undefined;
            result(req, answer);
          });
        } else if (effect.type === 'open') {
          const ok = gesture && navigate(env, effect.target);
          gesture = false;
          result(req, ok ? { ok } : { ok, error: 'not-allowed' });
        } else {
          result(req, invalid);
        }
      }
    },
    visible(on: boolean): void {
      visible = on;
      tick();
      if (!on) {
        const pending = [...reads.keys()];
        stopReads();
        closeConfirm?.();
        for (const req of pending) result(req, cancelled);
      }
    },
    dispose(): void {
      disposed = true;
      clearInterval(timer);
      stopReads();
      closeConfirm?.();
    },
  };
}
