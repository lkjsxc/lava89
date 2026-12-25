// What finishes after the reader moved on: a picture still uploading as Quote is pressed, and an article a relay
// accepts after its editor was closed.
import * as L from 'lava89-tiles';
import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult, ActWatch } from '../src/engine/client.ts';
import { createDeliveryWatches } from '../src/engine/client-delivery.ts';
import type { Action, FromEngine, NoteRow } from '../src/engine/protocol.ts';
import { loadViewState, saveViewState } from '../src/shared/view-state.ts';
import { mountArticles } from '../src/views/articles.ts';
import { mountCompose } from '../src/views/compose.ts';
import {
  contentOf,
  listDrafts,
  newDraft,
  putDraft,
  recordSending,
} from '../src/views/write-store.ts';
import { createOpener } from '../src/wm/open-tab.ts';
import { person, setup } from './wishes-support.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

it('a quote leaves a Post whose picture is still uploading alone', () => {
  const x = setup();
  x.engine.act = vi.fn(() => new Promise<ActResult>(() => {})); // the media server has not answered
  const off = mountCompose(x.el, x.env);
  const picker = x.el.querySelector('input[type=file]') as HTMLInputElement;
  const file = new File(['pixels'], 'cat.png', { type: 'image/png' });
  Object.defineProperty(picker, 'files', { configurable: true, value: [file] });
  picker.dispatchEvent(new Event('change'));
  expect(x.el.querySelectorAll('.thumb')).toHaveLength(1);
  let root: L.LayoutNode = L.split('row', [L.pane(['home']), L.pane(['compose'])]);
  const unmount = vi.fn(off);
  const opener = createOpener({
    root: () => root,
    touched: () => '',
    touch: () => undefined,
    set: (next) => void (root = next),
    show: () => undefined,
    own: {
      fresh: (kind) => `${kind}~2`,
      held: () => loadViewState(x.env.instance),
      unmount,
      revive: () => true,
    },
  });
  opener.from('home')('compose', { quote: 'f'.repeat(64) });
  expect(unmount).not.toHaveBeenCalled();
  expect(L.views(root)).toContain('compose~2');
  off();
  // The file went with the page: the Post is blank again when it comes back.
  mountCompose(x.el, x.env)();
  expect(loadViewState<{ attaching: true }>(x.env.instance).attaching).toBeUndefined();
});

it('an article accepted after Back is recorded as published and keeps its first date', async () => {
  const x = setup();
  const deliveries = createDeliveryWatches(() => {});
  const sent: { action: Action; watch?: ActWatch }[] = [];
  x.engine.act = vi.fn((action: Action, watch?: ActWatch) => {
    if (action.a === 'publish') {
      deliveries.add(`r${sent.length}`, watch);
      sent.push({ action, watch });
    }
    return new Promise<ActResult>(() => {});
  });
  const off = mountArticles('write')(x.el, x.env);
  for (const field of ['.wtitle', '.wbody']) {
    const area = x.el.querySelector(field) as HTMLTextAreaElement;
    area.value = 'Words';
    area.dispatchEvent(new Event('input'));
  }
  const press = (selector: string): void =>
    (x.el.querySelector(selector) as HTMLButtonElement).click();
  press('.wbar-row > .btn');
  expect(sent).toHaveLength(1);
  const action = sent[0]?.action as Extract<Action, { a: 'publish' }>;
  const first = action.what.k === 'note' && action.what.draft.longForm?.publishedAt;
  expect(first).toBeTypeOf('number');
  sent[0]?.watch?.signed?.('e'.repeat(64));
  press('.wback');
  press('[data-section=yours]');
  press('.wdraft-open'); // opened again before a relay answered
  deliveries.receive({
    t: 'delivery',
    req: 'r0',
    relays: [{ url: 'wss://relay.test/', state: 'ok' }],
  } as Extract<FromEngine, { t: 'delivery' }>);
  await new Promise((done) => setTimeout(done));
  expect(listDrafts()[0]?.publishedAt).toBe(first);
  expect(deliveries.ids()).toEqual([]);
  press('.wback'); // the second editor saves its older copy as it closes
  expect(listDrafts()[0]?.published).toBeDefined();
  expect(x.el.querySelector('.wdraft')).toBeNull();
  off();
});

it('an article whose page closed before an answer is recorded once a relay serves it', () => {
  const x = setup();
  const id = 'e'.repeat(64);
  const sent = newDraft(person.pubkey, { title: 'Words', body: 'Words' });
  const record = { as: person.pubkey, publishedAt: 5000, published: contentOf(sent) };
  putDraft(sent);
  recordSending(sent.id, { id, ...record });
  const off = mountArticles('write')(x.el, x.env);
  const look = x.requests.find((r) => r.query.show === 'articles');
  const row = (relayed?: true) =>
    [{ kind: 'note', key: id, id, article: { relayed } }] as unknown as NoteRow[];
  look?.handlers.rows(row(), true, true); // the copy on this device proves nothing
  expect(listDrafts()[0]?.published).toBeUndefined();
  look?.handlers.rows(row(true), true, true);
  expect(listDrafts()[0]).toMatchObject({ publishedAt: 5000, published: record.published });
  expect(listDrafts()[0]?.sending).toBeUndefined();
  expect(look?.closed).toBe(true);
  off();
});

it('a second Publish of an article that may be out keeps its first date', () => {
  const x = setup();
  const sent = newDraft(person.pubkey, { title: 'Words', body: 'Words' });
  const sending = { id: 'e'.repeat(64), as: person.pubkey, publishedAt: 5000, published: 'old' };
  putDraft({ ...sent, sending });
  saveViewState(x.env.instance, { place: 'write', draft: sent.id });
  const off = mountArticles('write')(x.el, x.env);
  (x.el.querySelector('.wbar-row > .btn') as HTMLButtonElement).click();
  expect(x.act).toHaveBeenCalledWith(
    expect.objectContaining({
      what: expect.objectContaining({
        draft: expect.objectContaining({
          longForm: expect.objectContaining({ publishedAt: 5000 }),
        }),
      }),
    }),
    expect.anything(),
  );
  off();
});
