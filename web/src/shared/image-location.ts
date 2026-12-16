// A phone writes where a photo was taken into the photo itself: the EXIF GPS block, sometimes an XMP packet too.
// Every upload sends a copy without it (docs/media-uploads.md#location); the file on the device is never changed.
// Lossless: pixels and every other tag, Orientation included, stay byte for byte. GPS values are zeroed in place,
// so no offset moves, and an XMP packet that names a position is dropped. JPEG and WebP only: PNG would need its
// chunk checksums rewritten, and HEIC/AVIF are not what browsers hand a page (iOS converts its photos to JPEG).

export type Cleaned = { bytes: ArrayBuffer; removed: boolean };

const GPS_IFD = 0x8825;
const LATITUDE = 2;
const LONGITUDE = 4;
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]; // bytes per value of TIFF types 1 to 12
const EXIF = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const PLACE = /GPS(Latitude|Longitude)/;

const startsWith = (u8: Uint8Array, at: number, bytes: readonly number[]): boolean =>
  bytes.every((b, i) => u8[at + i] === b);
const ascii = (u8: Uint8Array, at: number, len: number): string =>
  new TextDecoder('latin1').decode(u8.subarray(at, at + len));
const ascii4 = (u8: Uint8Array, at: number): string => ascii(u8, at, 4);

/** Empties the GPS block of the TIFF structure at `start`. True when that block held a latitude or longitude. */
export function scrubTiff(u8: Uint8Array, start: number, length: number): boolean {
  const end = Math.min(u8.length, start + length);
  if (end - start < 8) return false;
  const le = u8[start] === 0x49 && u8[start + 1] === 0x49;
  if (!le && !(u8[start] === 0x4d && u8[start + 1] === 0x4d)) return false;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u16 = (at: number): number => view.getUint16(at, le);
  const u32 = (at: number): number => view.getUint32(at, le);
  if (u16(start + 2) !== 42) return false;
  const first = start + u32(start + 4);
  if (first + 2 > end) return false;
  for (let i = 0, n = u16(first); i < n; i++) {
    const entry = first + 2 + i * 12;
    if (entry + 12 > end) return false;
    if (u16(entry) !== GPS_IFD) continue;
    const gps = start + u32(entry + 8);
    if (gps + 2 > end) return false;
    let place = false;
    for (let j = 0, m = u16(gps); j < m; j++) {
      const at = gps + 2 + j * 12;
      if (at + 12 > end) break;
      const tag = u16(at);
      const size = (SIZES[u16(at + 2)] ?? 0) * u32(at + 4);
      const value = size > 4 ? start + u32(at + 8) : at + 8;
      const inside = value + size <= end;
      if ((tag === LATITUDE || tag === LONGITUDE) && inside)
        place ||= u8.subarray(value, value + size).some((b) => b !== 0);
      if (size > 4 && inside) u8.fill(0, value, value + size);
      u8.fill(0, at, at + 12);
    }
    // An empty block: its zeroed first entry now reads as "no next block".
    view.setUint16(gps, 0, le);
    return place;
  }
  return false;
}

function jpeg(u8: Uint8Array): Cleaned {
  let removed = false;
  const drop: [number, number][] = [];
  let p = 2;
  while (p + 4 <= u8.length && u8[p] === 0xff) {
    const marker = u8[p + 1] ?? 0;
    if (marker === 0xff) {
      p += 1; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // the image data: no metadata segment follows
    const len = ((u8[p + 2] ?? 0) << 8) | (u8[p + 3] ?? 0);
    if (len < 2 || p + 2 + len > u8.length) break;
    if (marker === 0xe1) {
      const body = p + 4;
      if (startsWith(u8, body, EXIF)) removed = scrubTiff(u8, body + 6, len - 8) || removed;
      else if (PLACE.test(ascii(u8, body, len - 2))) drop.push([p, p + 2 + len]);
    }
    p += 2 + len;
  }
  if (!drop.length) return { bytes: u8.buffer as ArrayBuffer, removed };
  return { bytes: without(u8, drop), removed: true };
}

function webp(u8: Uint8Array): Cleaned {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let removed = false;
  const drop: [number, number][] = [];
  let flags = -1;
  for (let p = 12; p + 8 <= u8.length; ) {
    const kind = ascii4(u8, p);
    const size = view.getUint32(p + 4, true);
    const next = p + 8 + size + (size & 1);
    if (p + 8 + size > u8.length) break;
    if (kind === 'VP8X') flags = p + 8;
    else if (kind === 'EXIF') {
      const tiff = startsWith(u8, p + 8, EXIF) ? p + 14 : p + 8;
      removed = scrubTiff(u8, tiff, size - (tiff - p - 8)) || removed;
    } else if (kind === 'XMP ' && PLACE.test(ascii(u8, p + 8, size)))
      drop.push([p, Math.min(next, u8.length)]);
    p = next;
  }
  if (!drop.length) return { bytes: u8.buffer as ArrayBuffer, removed };
  if (flags >= 0) u8[flags] = (u8[flags] ?? 0) & ~0x04; // the container no longer says it carries XMP
  const out = without(u8, drop);
  new DataView(out).setUint32(4, out.byteLength - 8, true);
  return { bytes: out, removed: true };
}

function without(u8: Uint8Array, drop: readonly [number, number][]): ArrayBuffer {
  const gone = drop.reduce((sum, [a, b]) => sum + b - a, 0);
  const out = new Uint8Array(u8.length - gone);
  let from = 0;
  let to = 0;
  for (const [a, b] of drop) {
    out.set(u8.subarray(from, a), to);
    to += a - from;
    from = b;
  }
  out.set(u8.subarray(from), to);
  return out.buffer;
}

/**
 * The upload copy of `bytes` without the place it was taken, told by its first bytes rather than its stated type.
 * Works on the buffer it is given (each upload reads the file afresh); `removed` says a latitude or longitude was
 * there, so the composer can say so.
 */
export function withoutLocation(bytes: ArrayBuffer): Cleaned {
  const u8 = new Uint8Array(bytes);
  try {
    if (u8[0] === 0xff && u8[1] === 0xd8) return jpeg(u8);
    if (ascii4(u8, 0) === 'RIFF' && ascii4(u8, 8) === 'WEBP') return webp(u8);
  } catch {
    // A malformed header is sent as chosen; the media server decides whether it is a picture.
  }
  return { bytes, removed: false };
}
