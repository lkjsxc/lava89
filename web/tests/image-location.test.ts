import { expect, it } from 'vitest';
import { withoutLocation } from '../src/shared/image-location.ts';
import { EXIF, IMAGE, join, jpeg, segment, text, tiff, XMP } from './image-fixtures.ts';

it.each([true, false])(
  'leaves out a JPEG photo’s place, keeping its pixels and Orientation (le %s)',
  (le) => {
    const before = jpeg(le);
    const { bytes, removed } = withoutLocation(before.slice().buffer);
    const out = new Uint8Array(bytes);
    expect(removed).toBe(true);
    // The XMP packet that named the place is gone; the image data is untouched and still ends the file.
    expect(out.length).toBe(before.length - (XMP.length + 4));
    expect(out.slice(-IMAGE.length)).toEqual(IMAGE);
    const block = out.slice(2 + 9 + 4 + 6); // after SOI, the JFIF segment, the APP1 head and "Exif\0\0"
    const v = new DataView(block.buffer);
    expect(v.getUint16(18, le)).toBe(6);
    expect(v.getUint16(38, le)).toBe(0);
    expect(block.slice(40, 160).every((b) => b === 0)).toBe(true);
    expect(new TextDecoder('latin1').decode(out)).not.toContain('GPSLatitude');
  },
);

it('says nothing was removed from a photo without a place, and changes no byte', () => {
  const before = jpeg(true, false, false);
  const { bytes, removed } = withoutLocation(before.slice().buffer);
  expect(removed).toBe(false);
  // The empty GPS block is still emptied, but no latitude or longitude was there to report.
  expect(new Uint8Array(bytes).length).toBe(before.length);
  const plain = join(new Uint8Array([0xff, 0xd8]), segment(0xe0, text('JFIF\0')), IMAGE);
  expect(new Uint8Array(withoutLocation(plain.slice().buffer).bytes)).toEqual(plain);
});

it('leaves out a WebP photo’s place and its XMP, fixing the container', () => {
  const chunk = (kind: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + body.length + (body.length & 1));
    out.set(text(kind));
    new DataView(out.buffer).setUint32(4, body.length, true);
    out.set(body, 8);
    return out;
  };
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x0c; // EXIF and XMP present
  const xmp = text('<x:xmpmeta exif:GPSLongitude="139,45E"/>');
  const body = join(
    text('WEBP'),
    chunk('VP8X', vp8x),
    chunk('VP8L', text('pixels')),
    chunk('EXIF', tiff(true)),
    chunk('XMP ', xmp),
  );
  const file = join(text('RIFF'), new Uint8Array(4), body);
  new DataView(file.buffer).setUint32(4, body.length, true);
  const { bytes, removed } = withoutLocation(file.buffer);
  const out = new Uint8Array(bytes);
  expect(removed).toBe(true);
  expect(new DataView(bytes).getUint32(4, true)).toBe(out.length - 8);
  expect(out[20]).toBe(0x08);
  expect(new TextDecoder('latin1').decode(out)).not.toContain('GPS');
  expect(new TextDecoder('latin1').decode(out)).toContain('pixels');
});

it('sends anything it cannot read as it was chosen', () => {
  for (const odd of [
    new Uint8Array(),
    new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]),
    join(new Uint8Array([0xff, 0xd8]), segment(0xe1, join(EXIF, tiff(true).slice(0, 40)))),
    text('GIF89a'),
    text('RIFF\x10\0\0\0WEBPEXIF\xff\xff\xff\xff'),
  ]) {
    const copy = odd.slice();
    expect(() => withoutLocation(copy.buffer)).not.toThrow();
    expect(withoutLocation(odd.slice().buffer).removed).toBe(false);
  }
});
