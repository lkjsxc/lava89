// An exact public signed event, not a reconstruction from a displayed note.
// Reuse the engine's raw applet projection (which refuses hidden, private and CW events).
import type { Subscription } from '../engine/client-api.ts';
import { applyOps } from '../engine/ops.ts';
import type { AppletEvent, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState } from '../shared/view-state.ts';
import { copy } from './parts.ts';
import type { ViewEnv } from './view-def.ts';

export function eventJsonText(event: AppletEvent): string {
  return JSON.stringify(event, null, 2);
}

export function jsonLines(text: string): (string | { key: string })[] {
  // Only top-level JSON property names appear before a colon in this signed-event
  // shape; escaped quotes in the content or tag values must not be highlighted.
  return text
    .split(/^( {2}"[^"\\]+"(?=:))/m)
    .map((part, index) => (index % 2 ? { key: part } : part));
}

/** Each line has a hanging indent while its text retains the exact pretty JSON. */
function jsonLine(line: string, newline: boolean): HTMLElement {
  const indent = line.match(/^ */)?.[0].length ?? 0;
  return h(
    'span',
    { class: 'event-json-line', style: `padding-left:${indent}ch;text-indent:-${indent}ch` },
    jsonLines(line).map((part) =>
      typeof part === 'string' ? part : h('span', { class: 'muted' }, part.key),
    ),
    newline ? '\n' : '',
  );
}

export function eventJsonTitle(id: string): string {
  return t('eventJson.title', { id: id.slice(0, 6) });
}

export function mountEventJson(el: HTMLElement, env: ViewEnv): () => void {
  const { id } = loadViewState<{ id: string }>(env.instance);
  el.classList.add('event-json');
  if (!id || !/^[0-9a-f]{64}$/.test(id)) {
    el.replaceChildren(h('p', { class: 'muted' }, t('eventJson.unavailable')));
    return () => {};
  }
  env.setTitle(eventJsonTitle(id));
  let sub: Subscription | undefined;
  let rows: readonly Row[] = [];
  let generation = 0;
  let shown: AppletEvent | undefined;
  let account = '';
  const status = (loading: boolean): void => {
    shown = undefined;
    el.replaceChildren(
      h(
        'p',
        { class: 'muted', role: 'status' },
        t(loading ? 'feed.loading' : 'eventJson.unavailable'),
      ),
    );
  };
  const draw = (loading: boolean): void => {
    const row = rows.find((r) => r.kind === 'applet-event' && r.event?.id === id);
    const event = row?.kind === 'applet-event' ? row.event : undefined;
    if (!event) return status(loading);
    if (shown === event) return;
    shown = event;
    const text = eventJsonText(event);
    el.replaceChildren(
      h(
        'div',
        { class: 'event-json-tools' },
        h('button', { class: 'lnk', onclick: () => void copy(env, text) }, t('eventJson.copy')),
      ),
      h(
        'pre',
        { class: 'event-json-code' },
        text.split('\n').map((line, i, lines) => jsonLine(line, i < lines.length - 1)),
      ),
    );
  };
  const stop = (): void => {
    generation++;
    sub?.close();
    sub = undefined;
    rows = [];
    status(true);
  };
  const start = (): void => {
    const next = env.engine.me();
    if (sub && account === next && env.visible.get()) return;
    stop();
    if (!env.visible.get()) return;
    account = next;
    const own = generation;
    let loading = true;
    sub = env.engine.open(
      {
        source: 'custom',
        account: next || undefined,
        applet: { filter: { ids: [id], limit: 1 }, events: true },
      },
      {
        rows(next) {
          if (own !== generation) return;
          rows = next;
          draw(loading);
        },
        patch(ops) {
          if (own !== generation) return;
          rows = applyOps(rows, ops);
          draw(loading);
        },
        state(state) {
          if (own !== generation) return;
          loading = state.phase !== 'done' && state.phase !== 'failed';
          draw(loading);
        },
      },
      el,
      { visible: true },
    );
    sub.window('top', 0, 1, true);
  };
  const offAccount = env.engine.accounts.subscribe(start);
  const offVisible = env.visible.subscribe(start);
  start();
  return () => {
    offAccount();
    offVisible();
    stop();
  };
}
