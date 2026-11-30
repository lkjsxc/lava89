import type { Subscription } from '../engine/client.ts';
import type { AppletEvent, PatchOp, Query, Row, SubState } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { renderNote } from '../views/note.ts';
import { quoteCard } from '../views/note-quote.ts';
import { faceButton, nameButton } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import type { WireObject } from './abi.ts';

export const hexId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const localDay = (): number => Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
const windowSize = (filter: WireObject): number =>
  typeof filter.limit === 'number' && Number.isSafeInteger(filter.limit)
    ? Math.max(1, Math.min(100, filter.limit))
    : 50;

function changes(rows: Row[], ops: readonly PatchOp[]): void {
  for (const op of ops) {
    const key = op.op === 'insert' ? op.before : op.op === 'update' ? op.row.key : op.key;
    const at = rows.findIndex((row) => row.key === key);
    if (op.op === 'insert') rows.splice(at < 0 ? rows.length : at, 0, ...op.rows);
    else if (at >= 0) rows.splice(at, 1, ...(op.op === 'update' ? [op.row] : []));
  }
}

type Window = { rows: readonly Row[]; bottom: boolean; state?: SubState };
function readWindow(
  env: ViewEnv,
  query: Query,
  limit: number,
  draw: (window: Window) => void,
  owner?: HTMLElement,
): Subscription {
  let rows: Row[] = [];
  let bottom = false;
  let state: SubState | undefined;
  const update = (): void => draw({ rows: rows.slice(0, limit), bottom, state });
  const sub = env.engine.open(
    { ...query, account: env.engine.me() || undefined },
    {
      rows(next, _top, end) {
        rows = [...next];
        bottom = end;
        update();
      },
      patch(ops) {
        changes(rows, ops);
        update();
      },
      state(next) {
        state = next;
        update();
      },
    },
    owner,
    { visible: true },
  );
  sub.visible(true);
  sub.window('top', 0, limit, true);
  return sub;
}

type ReadResult =
  | { ok: true; value: { events: AppletEvent[]; complete: boolean; today: number } }
  | { ok: false; error: 'query-failed' | 'invalid-filter' };

export function queryEvents(
  env: ViewEnv,
  filter: WireObject,
  relays: string[],
  done: (result: ReadResult) => void,
): () => void {
  const limit = windowSize(filter);
  let current: Window = { rows: [], bottom: false };
  let closed = false;
  const sub = readWindow(
    env,
    { source: 'custom', applet: { filter, events: true, relays } },
    limit,
    (value) => {
      current = value;
      const { state } = value;
      if (state?.customFeedNotices?.length || state?.phase === 'failed' || value.bottom)
        queueMicrotask(finish);
    },
  );
  const time = setTimeout(finish, 4500);
  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(time);
    sub.close();
  }
  function finish(): void {
    if (closed) return;
    close();
    const { rows, bottom, state } = current;
    if (state?.customFeedNotices?.length) return done({ ok: false, error: 'invalid-filter' });
    if (state?.phase === 'failed' && !rows.length)
      return done({ ok: false, error: 'query-failed' });

    const events: AppletEvent[] = [];
    const encoder = new TextEncoder();
    let remaining = 112 * 1024; // Leave ABI room for the result envelope.
    let all = true;
    for (const row of rows) {
      if (row.kind !== 'applet-event' || !row.event) continue;
      remaining -= encoder.encode(JSON.stringify(row.event)).length + 1;
      if (remaining < 0) {
        all = false;
        break;
      }
      events.push(row.event);
    }
    const complete =
      all &&
      rows.length < limit &&
      bottom &&
      !!state?.relaysAsked &&
      state.relaysAnswered === state.relaysAsked;
    done({ ok: true, value: { events, complete, today: localDay() } });
  }
  return close;
}

const line = (text: string): HTMLElement => h('div', { class: 'empty' }, text);

export function appletReadSurface(
  env: ViewEnv,
  type: string,
  data: WireObject,
  owner: HTMLElement,
) {
  const id = data.id;
  const pubkey = data.pubkey;
  const filter = data.filter as WireObject | undefined;
  let visible = false;
  let sub: Subscription | undefined;
  const nodes = new Map<string, { row: Row; el: HTMLElement }>(); // Bound by the current window.
  const bind = (query: Query, limit: number, draw: (value: Window) => void): void => {
    sub = readWindow(env, query, limit, draw, owner);
  };
  const notes = (value: Window): void => {
    const rows = value.rows.filter((row) => row.kind === 'note');
    const next = new Set(rows.map((row) => row.key));
    for (const key of nodes.keys()) if (!next.has(key)) nodes.delete(key);
    if (!rows.length) {
      const state = value.state;
      const text =
        state?.phase === 'failed' || state?.customFeedNotices?.length
          ? t('applet.readFailed')
          : state && state.phase !== 'cache'
            ? t('applet.noNotes')
            : t('applet.reading');
      if (owner.textContent !== text) owner.replaceChildren(line(text));
      return;
    }
    const content = rows.map((row) => {
      const old = nodes.get(row.key);
      if (old?.row === row) return old.el;
      const el = renderNote(row, env, false, { previous: old?.el });
      nodes.set(row.key, { row, el });
      return el;
    });
    // Keep unchanged rows mounted, including loaded media and focused actions.
    let at = 0;
    for (const node of content) {
      if (owner.children[at] !== node) owner.insertBefore(node, owner.children[at] ?? null);
      at++;
    }
    while (owner.children.length > at) owner.lastElementChild?.remove();
    sub?.near(rows.slice(0, 20).map((row) => row.id));
  };
  const quote = (value: Window, ref: string): void => {
    const row = value.rows.find((row) => row.kind === 'note' && row.id === ref);
    const card =
      row?.kind === 'note' && !row.hidden
        ? quoteCard(
            {
              state: 'ok',
              id: row.id,
              author: row.author,
              at: row.at,
              segments: row.segments,
              media: row.media,
              cw: row.cw,
              eventKind: row.eventKind,
              previews: row.previews,
              nextId: row.quotes[0]?.id,
            },
            env,
            '',
          )
        : quoteCard(
            {
              id: ref,
              state:
                row?.kind === 'note' && row.hidden
                  ? 'muted'
                  : value.bottom || value.state?.phase === 'done' || value.state?.phase === 'failed'
                    ? 'missing'
                    : 'loading',
            },
            env,
            '',
          );
    owner.replaceChildren(card);
  };
  const profile = (key: string, value?: Window): void => {
    const row = value?.rows.find((row) => row.kind === 'person' && row.author.pubkey === key);
    const author = row?.kind === 'person' ? row.author : knownPerson(key);
    owner.replaceChildren(
      author
        ? h(
            'span',
            { class: 'applet-profile' },
            faceButton(author, env, 'av sm'),
            nameButton(author, env),
          )
        : h(
            'button',
            { type: 'button', class: 'btn', onclick: () => env.open('profile', { pubkey: key }) },
            t('applet.profile'),
          ),
    );
  };
  const release = (): void => {
    sub?.close();
    sub = undefined;
  };
  return {
    visible(on: boolean): void {
      if (visible === on) return;
      visible = on;
      if (!on) return release();
      if (type === 'notes' && filter)
        bind({ source: 'custom', applet: { filter } }, windowSize(filter), notes);
      else if (type === 'note' && hexId(id))
        bind({ source: 'thread', id }, 8, (value) => quote(value, id));
      else if (type === 'profile' && hexId(pubkey)) {
        profile(pubkey);
        bind({ source: 'people', ref: pubkey }, 1, (value) => profile(pubkey, value));
      }
    },
    dispose: release,
  };
}
