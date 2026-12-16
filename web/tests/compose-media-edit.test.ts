import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult, ActWatch } from '../src/engine/client.ts';
import type { Action } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSignal } from '../src/shared/signal.ts';
import { createAttachments } from '../src/views/compose-media.ts';
import { fresh, turnLeft } from '../src/views/image-edit-geometry.ts';
import type { Edited } from '../src/views/image-editor.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { jpeg } from './image-fixtures.ts';

const editor = vi.hoisted(() => ({
  open: vi.fn<(file: File, start?: unknown) => Promise<Edited | undefined>>(),
}));
vi.mock('../src/views/image-editor.ts', () => ({ openImageEditor: editor.open }));
afterEach(() => {
  setLang('en');
  editor.open.mockReset();
});

function setup() {
  setLang('en');
  const act = vi.fn<(action: Action, watch?: ActWatch) => Promise<ActResult>>();
  act.mockImplementation(async (a) => ({
    t: 'result',
    req: 'upload',
    ok: true,
    uploaded: {
      url: `https://media.example/${a.a === 'upload' ? a.name : ''}`,
      type: 'image',
      mime: 'image/jpeg',
    },
  }));
  const env = {
    visible: createSignal(true),
    engine: {
      me: () => 'author',
      accounts: createSignal({ accounts: [] }),
      act,
      open: () => ({ window() {}, visible() {}, close() {} }),
    },
  } as unknown as ViewEnv;
  const changed = vi.fn();
  const attachments = createAttachments(env, changed);
  const uploads = () => act.mock.calls.map(([a]) => (a.a === 'upload' ? a : undefined)!);
  return { attachments, act, changed, uploads };
}
const photo = () => new File([jpeg(true).slice()], 'IMG_0412.jpg', { type: 'image/jpeg' });
const mark = async (el: HTMLElement): Promise<HTMLButtonElement> => {
  await vi.waitFor(() => expect(el.querySelector<HTMLButtonElement>('.ed')?.hidden).toBe(false));
  return el.querySelector<HTMLButtonElement>('.ed')!;
};

it('uploads a photo at once, without the place it was taken, and says so', async () => {
  const x = setup();
  x.attachments.add([photo()]);
  await vi.waitFor(() => expect(x.attachments.status()).toBe('ready'));
  const sent = new TextDecoder('latin1').decode(x.uploads()[0]!.bytes);
  expect(sent).not.toContain('GPSLatitude');
  expect(x.attachments.el.querySelector('.place')?.textContent).toBe('No location');
  expect(editor.open).not.toHaveBeenCalled();
  x.attachments.dispose();
});

it('swaps in the edited copy on Done and reopens the editor on the chosen file', async () => {
  const x = setup();
  const chosen = photo();
  x.attachments.add([chosen]);
  const copy = new File(['edited'], 'IMG_0412.jpg', { type: 'image/jpeg' });
  const edit = turnLeft(fresh());
  editor.open.mockResolvedValueOnce({ file: copy, edit });
  (await mark(x.attachments.el)).click();
  await vi.waitFor(() => expect(x.uploads()).toHaveLength(2));
  expect(editor.open).toHaveBeenLastCalledWith(chosen, undefined);
  expect(new TextDecoder().decode(x.uploads()[1]!.bytes)).toBe('edited');
  expect(x.changed).toHaveBeenCalledWith(false, true);
  await vi.waitFor(() => expect(x.attachments.status()).toBe('ready'));
  expect(x.attachments.count()).toBe(1);
  expect(x.attachments.media().map((m) => m.url)).toEqual(['https://media.example/IMG_0412.jpg']);
  // A second edit starts from the chosen file and the first edit, never from the copy.
  editor.open.mockResolvedValueOnce(undefined);
  (await mark(x.attachments.el)).click();
  await vi.waitFor(() => expect(editor.open).toHaveBeenCalledTimes(2));
  expect(editor.open).toHaveBeenLastCalledWith(chosen, edit);
  expect(x.uploads()).toHaveLength(2);
  // Reset to the picture as chosen: the chosen file uploads again, and the next edit starts fresh.
  editor.open.mockResolvedValueOnce({ file: chosen, edit: undefined });
  (await mark(x.attachments.el)).click();
  await vi.waitFor(() => expect(x.uploads()).toHaveLength(3));
  editor.open.mockResolvedValueOnce(undefined);
  (await mark(x.attachments.el)).click();
  await vi.waitFor(() => expect(editor.open).toHaveBeenCalledTimes(4));
  expect(editor.open).toHaveBeenLastCalledWith(chosen, undefined);
  x.attachments.dispose();
});

it('offers no Edit for a GIF, which would lose its motion', async () => {
  const x = setup();
  x.attachments.add([new File(['GIF89a'], 'loop.gif', { type: 'image/gif' })]);
  await vi.waitFor(() => expect(x.attachments.status()).toBe('ready'));
  await new Promise((r) => setTimeout(r, 0));
  expect(x.attachments.el.querySelector<HTMLButtonElement>('.ed')?.hidden).toBe(true);
  x.attachments.dispose();
});
