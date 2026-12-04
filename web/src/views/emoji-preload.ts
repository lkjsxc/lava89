// A visible composer can warm the same data and images the picker will use.
import type { Engine } from '../engine/client-api.ts';
import type { EmojiRow } from '../engine/protocol.ts';
import { emojiTable } from '../shared/emoji-table.ts';
import { type Used, usedEmoji } from '../shared/emoji-used.ts';
import { h } from '../shared/h.ts';
import { cachedImage, mediaSource, prefetchImage } from '../shared/media-source.ts';
import { patched } from './emoji-sections.ts';
import type { ViewEnv } from './registry.ts';

const START_DELAY = 160;
const READ_MS = 2500;
const KEEP_MS = 60_000;
const MAX_PICTURES = 8;
const CONCURRENT = 3;
const MAX_PIXELS = 1024 * 1024;

type Warm = {
  readonly account: string;
  readonly owner: WeakRef<HTMLElement>;
  readonly until: number;
  rows: readonly EmojiRow[];
  history: readonly Used[];
  stop(): void;
  forget(): void;
};

// One current account and one finite run per engine, with at most eight retained images.
const warmed = new WeakMap<Engine, Warm>();

export function emojiWarmData(engine: Engine, account: string): Warm | undefined {
  const state = warmed.get(engine);
  return state?.account === account && state.until > Date.now() ? state : undefined;
}

function startWarm(engine: Engine, owner: HTMLElement): void {
  const account = engine.me();
  if (emojiWarmData(engine, account)) return;
  warmed.get(engine)?.forget();
  void emojiTable();
  if (!account) return;

  const active = new Map<string, () => void>();
  const attempted = new Set<string>();
  const pictures = new Map<string, HTMLImageElement>();
  const state: Warm = {
    account,
    owner: new WeakRef(owner),
    until: Date.now() + KEEP_MS,
    rows: [],
    history: [],
    stop,
    forget,
  };
  warmed.set(engine, state);
  let closed = false;
  const deadline = setTimeout(stop, READ_MS);
  const expiry = setTimeout(forget, KEEP_MS);
  const rows = engine.open(
    { source: 'emoji-prefetch', account },
    {
      rows(next) {
        state.rows = next.filter((row): row is EmojiRow => row.kind === 'emoji');
        schedule();
      },
      patch(ops) {
        state.rows = patched(state.rows, ops);
        schedule();
      },
    },
    undefined,
    { visible: true },
  );
  rows.window('top', 0, 24);
  rows.visible(true);
  const closeHistory = engine.emojiHistory?.watch(account, (message) => {
    state.history = message.picks;
    schedule();
  });

  function stop(): void {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    rows.close();
    closeHistory?.();
    for (const release of active.values()) release();
    active.clear();
  }

  function forget(): void {
    stop();
    clearTimeout(expiry);
    pictures.clear();
    if (warmed.get(engine) === state) warmed.delete(engine);
  }

  function schedule(): void {
    if (closed) return;
    const groups = new Set<string>();
    const firstInSet = state.rows.filter((row) => {
      if (groups.has(row.source)) return false;
      groups.add(row.source);
      return true;
    });
    const urls = [
      ...usedEmoji(Date.now(), state.history).map((pick) => pick.url),
      ...firstInSet.map((row) => row.url),
      ...state.rows.map((row) => row.url),
    ];
    for (const url of urls) {
      if (active.size >= CONCURRENT || attempted.size >= MAX_PICTURES) break;
      const candidate = url && mediaSource(url);
      if (!candidate?.startsWith('https:') || attempted.has(candidate) || cachedImage(candidate))
        continue;
      const source = candidate;
      attempted.add(source);
      const image = h('img', { decoding: 'async', fetchpriority: 'low' });
      function done(): void {
        if (active.delete(source)) schedule();
      }
      const load = (): void => {
        if (image.naturalWidth * image.naturalHeight > MAX_PIXELS) {
          image.removeAttribute('src');
          done();
          return;
        }
        void image.decode().then(() => {
          if (!closed) pictures.set(source, image);
          done();
        }, done);
      };
      image.addEventListener('load', load, { once: true });
      const release = prefetchImage(image, source, () => {
        image.removeEventListener('load', load);
        done();
      });
      active.set(source, () => {
        image.removeEventListener('load', load);
        release();
      });
    }
  }
}

export function bindEmojiWarm(env: ViewEnv, button: HTMLElement): () => void {
  const engine = env.engine;
  const network = (
    navigator as Navigator & {
      connection?: EventTarget & { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ready = (): boolean =>
    env.visible.get() &&
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    engine.info.get() !== null &&
    !engine.posting?.get() &&
    !network?.saveData &&
    network?.effectiveType !== 'slow-2g' &&
    network?.effectiveType !== '2g';

  const schedule = (): void => {
    clearTimeout(timer);
    const state = warmed.get(engine);
    if (!ready() || (state && state.account !== engine.me())) {
      if (state?.owner.deref() === button) state.stop();
      if (!ready()) return;
    }
    if (!emojiWarmData(engine, engine.me()))
      timer = setTimeout(() => {
        if (ready() && button.isConnected) startWarm(engine, button);
      }, START_DELAY);
  };

  const near = (): void => {
    if (!ready()) return;
    clearTimeout(timer);
    startWarm(engine, button);
  };
  const subscriptions = [
    env.visible.subscribe(schedule),
    engine.info.subscribe(schedule),
    engine.accounts.subscribe(schedule),
    engine.posting?.subscribe(schedule),
  ];
  document.addEventListener('visibilitychange', schedule);
  network?.addEventListener('change', schedule);
  button.addEventListener('pointerenter', near);
  button.addEventListener('focus', near);
  schedule();
  return () => {
    clearTimeout(timer);
    for (const unsubscribe of subscriptions) unsubscribe?.();
    document.removeEventListener('visibilitychange', schedule);
    network?.removeEventListener('change', schedule);
    button.removeEventListener('pointerenter', near);
    button.removeEventListener('focus', near);
    const state = warmed.get(engine);
    if (state?.owner.deref() === button) state.stop();
  };
}
