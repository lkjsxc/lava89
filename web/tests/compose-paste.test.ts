import { expect, it } from 'vitest';
import { takeFiles } from '../src/views/compose-media-state.ts';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const url = `data:image/png;base64,${png}`;
const html = `<!--StartFragment--><div><IMG alt="photo" SRC='${url}'></div><!--EndFragment-->`;
const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));

function paste(data: DataTransfer) {
  const area = document.createElement('textarea');
  const batches: File[][] = [];
  takeFiles(document.createElement('div'), area, document.createElement('input'), (files) =>
    batches.push(Array.from(files ?? [])),
  );
  const event = new ClipboardEvent('paste', { clipboardData: data, cancelable: true });
  area.dispatchEvent(event);
  return { prevented: event.defaultPrevented, batches };
}

it('keeps the normal file once when also offered as an item, HTML and text', () => {
  const data = new DataTransfer();
  const photo = new File([bytes], 'photo.png', { type: 'image/png' });
  data.items.add(photo);
  data.setData('text/html', html);
  data.setData('text/plain', 'photo');
  const result = paste(data);
  expect(result).toEqual({ prevented: true, batches: [[photo]] });
  expect(result.batches[0]?.[0]).toBe(photo);
});

it('reads image items during paste when the clipboard file list is empty', () => {
  const data = new DataTransfer();
  const photo = new File([bytes], 'history.png', { type: 'image/png' });
  data.items.add(photo);
  Object.defineProperty(data, 'files', { value: [] });
  data.setData('text/plain', 'photo');
  data.setData('text/html', html);
  const result = paste(data);
  expect(result.prevented).toBe(true);
  expect(result.batches).toHaveLength(1);
  expect(result.batches[0]).toHaveLength(1);
  expect(result.batches[0]?.[0]).toBe(photo);
});

it.each([
  ['HTML', html, ''],
  ['URI list', '', `# history\r\n${url}\r\n`],
  ['HTML and URI list', html, url],
])(
  'attaches the original image bytes once from %s and suppresses fallback text',
  async (_, markup, uri) => {
    const data = new DataTransfer();
    data.setData('text/html', markup);
    data.setData('text/uri-list', uri);
    data.setData('text/plain', 'photo');
    const result = paste(data);
    expect(result.prevented).toBe(true);
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0]).toHaveLength(1);
    const file = result.batches[0]![0]!;
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  },
);

it.each([
  ['text/plain', 'ordinary text'],
  ['text/plain', url],
  ['text/html', `article text ${html}`],
  ['text/html', '<img src="file:///tmp/photo.png">'],
  ['text/html', '<img src="blob:https://example.org/id">'],
  ['text/html', '<img src="https://example.org/photo.png">'],
  ['text/html', '<img src="data:image/png;base64,???">'],
  ['text/uri-list', 'data:text/plain;base64,QQ=='],
  ['text/uri-list', 'file:///tmp/photo.png'],
])('leaves the native paste alone for %s %s', (format, content) => {
  const data = new DataTransfer();
  data.setData(format, content);
  expect(paste(data)).toEqual({ prevented: false, batches: [] });
});

it('keeps the image MIME supplied only by the file item', async () => {
  const data = new DataTransfer();
  data.items.add(new File([bytes], 'history'));
  const item = data.items[0]!;
  Object.defineProperty(item, 'type', { value: 'image/png' });
  Object.defineProperty(data, 'files', { value: [] });
  const result = paste(data);
  expect(result.prevented).toBe(true);
  const file = result.batches[0]![0]!;
  expect(file.type).toBe('image/png');
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
});
