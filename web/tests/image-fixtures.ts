// Small photos built byte by byte: a phone's EXIF Orientation and GPS block, an XMP packet naming the place.
/** A TIFF block like a phone's: Orientation 6 and a GPS block with version, N, latitude and longitude. */
export function tiff(le: boolean, place = true): Uint8Array {
  const out = new Uint8Array(160);
  const v = new DataView(out.buffer);
  const u16 = (at: number, x: number) => v.setUint16(at, x, le);
  const u32 = (at: number, x: number) => v.setUint32(at, x, le);
  out.set(le ? [0x49, 0x49] : [0x4d, 0x4d]);
  u16(2, 42);
  u32(4, 8);
  u16(8, 2); // IFD0: Orientation, GPSInfo
  u16(10, 0x0112), u16(12, 3), u32(14, 1), u16(18, 6);
  u16(22, 0x8825), u16(24, 4), u32(26, 1), u32(30, 38);
  u32(34, 0);
  const gps = 38;
  u16(gps, 4);
  const entry = (i: number, tag: number, type: number, count: number, value: number) => {
    const at = gps + 2 + i * 12;
    u16(at, tag), u16(at + 2, type), u32(at + 4, count), u32(at + 8, value);
  };
  entry(0, 0, 1, 4, 0x00000202); // GPSVersionID 2.2.0.0, inline
  entry(1, 1, 2, 2, 0x0000004e); // GPSLatitudeRef "N", inline
  entry(2, 2, 5, 3, 100); // GPSLatitude, 3 rationals at 100
  entry(3, 4, 5, 3, 124); // GPSLongitude, 3 rationals at 124
  u32(gps + 2 + 4 * 12, 0);
  if (place)
    for (let i = 0; i < 6; i++) u32(100 + i * 4, i % 2 ? 1 : 35 + i), u32(124 + i * 4, 139);
  return out;
}
export const segment = (marker: number, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(body.length + 4);
  out.set([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]);
  out.set(body, 4);
  return out;
};
export const join = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};
export const text = (s: string): Uint8Array => new TextEncoder().encode(s);
export const EXIF = text('Exif\0\0');
export const XMP = text(
  'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><exif:GPSLatitude>35,40N</exif:GPSLatitude>',
);
export const IMAGE = join(
  new Uint8Array([0xff, 0xda, 0, 4, 1, 2]),
  text('pixels'),
  new Uint8Array([0xff, 0xd9]),
);
export const jpeg = (le: boolean, place = true, xmp = true): Uint8Array =>
  join(
    new Uint8Array([0xff, 0xd8]),
    segment(0xe0, text('JFIF\0')),
    segment(0xe1, join(EXIF, tiff(le, place))),
    xmp ? segment(0xe1, XMP) : new Uint8Array(),
    IMAGE,
  );
