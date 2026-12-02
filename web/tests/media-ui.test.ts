// Own-note media deletion (menu entry, picker, confirmation, every answer) and switching files in the media tab, on
// the mock engine's fixtures.
import { afterEach, expect, it, vi } from 'vitest';
import type { Engine } from '../src/engine/client.ts';
import { MEDIA_DELETE_FIXTURES } from '../src/engine/mock/media-delete.ts';
import type { Media, MediaDeleteResult, NoteRow } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { mountMedia } from '../src/views/media.ts';
import {
  mediaDeleteItem,
  openMediaDelete,
  saidText,
  saidTitle,
  sayResult,
} from '../src/views/media-delete.ts';
import type { ViewEnv } from '../src/views/registry.ts';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
});

function env(opts: { signer?: 'local' | 'none'; locked?: boolean; act?: Engine['act'] } = {}) {
  setLang('en');
  const layer = document.createElement('div');
  document.body.append(layer);
  const engine = {
    me: () => ME,
    accounts: createSignal({
      active: ME,
      accounts: [
        {
          author: { pubkey: ME },
          signer: opts.signer ?? 'local',
          locked: opts.locked ?? false,
          unread: 0,
        },
      ],
    }),
    act: opts.act ?? vi.fn(),
    // The media-server list: answered at once, empty.
    open: (_q: unknown, on: { rows: (r: unknown[], top: boolean, bottom: boolean) => void }) => {
      queueMicrotask(() => on.rows([], true, true));
      return { window: () => {}, close: () => {}, visible: () => {} };
    },
  } as unknown as Engine;
  return { engine, layer, instance: 'media-ui', visible: createSignal(true) } as unknown as ViewEnv;
}

const note = (media: readonly Media[], author = ME, own = true): NoteRow =>
  ({ id: 'n1', author: { pubkey: author }, mine: { own }, media }) as unknown as NoteRow;

it('offers the entry only on the active account own note with a deletable file', () => {
  const e = env();
  expect(mediaDeleteItem(note(MEDIA_DELETE_FIXTURES), e)?.label).toBe(t('mdel.menu'));
  expect(mediaDeleteItem(note(MEDIA_DELETE_FIXTURES), e)?.off).toBe(false);
  // Someone else's note, or one marked own but written by another account of this device.
  expect(mediaDeleteItem(note(MEDIA_DELETE_FIXTURES, OTHER, false), e)).toBeNull();
  expect(mediaDeleteItem(note(MEDIA_DELETE_FIXTURES, OTHER, true), e)).toBeNull();
  // Only a file no host can delete: no entry.
  expect(mediaDeleteItem(note([MEDIA_DELETE_FIXTURES[2]!]), e)).toBeNull();
  expect(mediaDeleteItem(note([]), e)).toBeNull();
});

it('draws the entry off, saying why, when the account cannot sign', () => {
  for (const [opts, said] of [
    [{ signer: 'none' as const }, t('error.read-only')],
    [{ locked: true }, t('account.locked.toast')],
  ] as const) {
    const e = env(opts);
    const item = mediaDeleteItem(note(MEDIA_DELETE_FIXTURES), e)!;
    expect(item.off).toBe(true);
    item.run();
    expect(e.layer.textContent).toContain(said);
    expect(document.querySelector('.mdel-sheet')).toBeNull();
  }
});

it('lets the reader pick among several files; an undeletable one is shown off with its reason', () => {
  openMediaDelete(env(), note(MEDIA_DELETE_FIXTURES));
  const cells = [...document.querySelectorAll<HTMLButtonElement>('.mdel-sheet .mdel-cell')];
  expect(cells).toHaveLength(5);
  expect(cells.map((c) => c.disabled)).toEqual([false, false, true, false, false]);
  expect(cells[2]!.textContent).toContain(t('mdel.why.noHash'));
  expect(cells[1]!.textContent).toContain('nostr.build');
  cells[1]!.click();
  expect(document.querySelector('.mdel-sheet h2')!.textContent).toBe(
    t('mdel.confirm.title', { host: 'nostr.build' }),
  );
  // Back to the picture choice.
  [...document.querySelectorAll<HTMLButtonElement>('.mdel-sheet .btn')]
    .find((b) => b.textContent === t('mdel.back'))!
    .click();
  expect(document.querySelectorAll('.mdel-sheet .mdel-cell')).toHaveLength(5);
});

it('goes straight to an honest confirmation with one file, Cancel first in focus', () => {
  openMediaDelete(env(), note([MEDIA_DELETE_FIXTURES[0]!]));
  const sheet = document.querySelector('.mdel-sheet')!;
  expect(sheet.querySelector('.mdel-grid')).toBeNull();
  expect(sheet.querySelector('h2')!.textContent).toBe(
    t('mdel.confirm.title', { host: 'blossom.band' }),
  );
  const facts = sheet.querySelector('.mdel-facts')!.textContent;
  expect(facts).toContain(t('mdel.fact.only', { host: 'blossom.band' }));
  expect(facts).toContain(t('mdel.fact.note'));
  expect(facts).toContain(t('mdel.fact.copies'));
  expect(document.activeElement?.textContent).toBe(t('sheet.cancel'));
});

it('sends the request for the chosen file and says what the host answered', async () => {
  const answer: MediaDeleteResult = {
    ok: true,
    status: 'deleted',
    host: 'blossom.band',
    protocol: 'blossom',
    sha256: 'a'.repeat(64),
    httpStatus: 204,
  };
  const act = vi.fn(async () => ({ t: 'result', req: '1', ok: true, mediaDelete: answer }));
  openMediaDelete(env({ act: act as unknown as Engine['act'] }), note([MEDIA_DELETE_FIXTURES[0]!]));
  document.querySelector<HTMLButtonElement>('.mdel-sheet .btn.danger')!.click();
  await vi.waitFor(() => expect(document.querySelector('.mdel-sheet .mdel-ok')).not.toBeNull());
  expect(act).toHaveBeenCalledWith({
    a: 'media.delete',
    as: ME,
    url: MEDIA_DELETE_FIXTURES[0]!.url,
    sha256: 'a'.repeat(64),
  });
  expect(document.querySelector('.mdel-sheet h2')!.textContent).toBe(
    t('mdel.r.deleted', { host: 'blossom.band' }),
  );
});

it('says every engine status in its own words and calls nothing deleted without ok', () => {
  const statuses: MediaDeleteResult['status'][] = [
    'deleted',
    'not-found',
    'unauthorized',
    'unsupported',
    'rate-limited',
    'signer-rejected',
    'signed-out',
    'read-only',
    'locked',
    'loading',
    'failed',
  ];
  const base = { host: 'blossom.band', protocol: 'blossom' as const, sha256: null };
  const keys = statuses.map(
    (status) => sayResult({ ...base, ok: status === 'deleted', status }, null).key,
  );
  expect(keys).toEqual([
    'deleted',
    'notFound',
    'unauthorized',
    'unsupported',
    'rateLimited',
    'signer',
    'account',
    'account',
    'account',
    'account',
    'failed',
  ]);
  for (const status of statuses) {
    const said = sayResult({ ...base, ok: status === 'deleted', status }, null);
    expect(saidTitle(said)).not.toMatch(/mdel\./);
    expect(saidText(said)).not.toMatch(/mdel\./);
    if (status !== 'deleted')
      expect(saidTitle(said)).not.toBe(t('mdel.r.deleted', { host: 'blossom.band' }));
  }
  expect(sayResult({ ...base, ok: false, status: 'deleted' }, null).key).toBe('failed');
  expect(saidText(sayResult({ ...base, ok: false, status: 'locked' }, null))).toContain(
    t('account.locked.toast'),
  );
  // Both languages have every line.
  setLang('ja');
  for (const status of statuses)
    expect(saidTitle(sayResult({ ...base, ok: status === 'deleted', status }, null))).not.toBe('');
  setLang('en');
});

function viewer(media: readonly Media[], index = 0) {
  setLang('en');
  const instance = 'media-ui-viewer';
  saveViewState(instance, { media, index });
  const el = document.createElement('div');
  document.body.append(el);
  const e = { instance, visible: createSignal(true), setTitle: vi.fn(), close: vi.fn() };
  return { el, close: e.close, dispose: mountMedia(el, e as unknown as ViewEnv) };
}
const pictures = (n: number): Media[] =>
  Array.from({ length: n }, (_, i) => ({ type: 'image', url: `https://images.test/p${i}.png` }));
const src = (el: HTMLElement): string | null =>
  el.querySelector('.mstage > img')?.getAttribute('src') ?? null;

it('moves between files in place: arrows on the stage, keys and "2 / 4"', () => {
  const v = viewer(pictures(4), 1);
  const pos = v.el.querySelector('.mstage .mpos')!;
  const prev = v.el.querySelector<HTMLButtonElement>('.mstage .mnav.prev')!;
  const next = v.el.querySelector<HTMLButtonElement>('.mstage .mnav.next')!;
  expect(pos.textContent).toBe('2 / 4');
  expect(v.el.querySelector<HTMLElement>('.mnavs')!.hidden).toBe(false);
  next.click();
  expect(pos.textContent).toBe('3 / 4');
  expect(src(v.el)).toBe('https://images.test/p2.png');
  v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect(pos.textContent).toBe('4 / 4');
  expect(next.disabled).toBe(true);
  v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  prev.click();
  expect(pos.textContent).toBe('1 / 4');
  expect(prev.disabled).toBe(true);
  expect(src(v.el)).toBe('https://images.test/p0.png');
  expect(v.close).not.toHaveBeenCalled();
  v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(v.close).toHaveBeenCalledOnce();
  v.dispose();
});

it('keeps a single file as it was: no arrows, no count', () => {
  const v = viewer(pictures(1));
  expect(v.el.querySelector<HTMLElement>('.mnavs')!.hidden).toBe(true);
  v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect(src(v.el)).toBe('https://images.test/p0.png');
  v.dispose();
});

it('fetches one neighbour each side once the shown picture has loaded, and lets them go', () => {
  const v = viewer(pictures(4), 1);
  const made: HTMLImageElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const el = create(tag);
    if (tag === 'img') made.push(el as HTMLImageElement);
    return el;
  }) as typeof document.createElement);
  v.el.querySelector('.mstage > img')!.dispatchEvent(new Event('load'));
  expect(made.map((i) => i.getAttribute('src')).sort()).toEqual([
    'https://images.test/p0.png',
    'https://images.test/p2.png',
  ]);
  v.dispose();
  expect(made.every((i) => !i.hasAttribute('src'))).toBe(true);
});
