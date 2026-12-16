// The arithmetic of the picture editor (docs/design.md#writing-and-acting), apart from the DOM so it is tested alone.
// The picture as shown is the original turned left `turns` quarter turns and then, if `flip`, mirrored left to
// right. The crop is a rectangle in that shown picture, in fractions of its width and height (0 to 1).

export type Rect = { x: number; y: number; w: number; h: number };
export type Aspect = 'free' | 'original' | 'square' | 'portrait' | 'wide';
export type Edit = { turns: number; flip: boolean; aspect: Aspect; crop: Rect };
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const ASPECTS: readonly Aspect[] = ['free', 'original', 'square', 'portrait', 'wide'];
const RATIOS: Partial<Record<Aspect, number>> = { square: 1, portrait: 4 / 5, wide: 16 / 9 };
/** iOS Safari refuses a canvas over 16,777,216 pixels; an edited copy stays within it. */
export const MOST_PIXELS = 4096 * 4096;
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
const EPSILON = 1e-6;

export const fresh = (): Edit => ({ turns: 0, flip: false, aspect: 'free', crop: { ...FULL } });
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** The shown picture's size in pixels: a quarter turn swaps width and height. */
export function shownSize(width: number, height: number, turns: number): [number, number] {
  return turns % 2 ? [height, width] : [width, height];
}

/** True when the edit would give back the picture as it was chosen. */
export function untouched(edit: Edit): boolean {
  const c = edit.crop;
  return (
    edit.turns % 4 === 0 &&
    !edit.flip &&
    c.x < EPSILON &&
    c.y < EPSILON &&
    c.w > 1 - EPSILON &&
    c.h > 1 - EPSILON
  );
}

/** The crop's width over height in fractions of the shown picture, for a shape; undefined when free. */
export function fractionRatio(aspect: Aspect, shownW: number, shownH: number): number | undefined {
  if (aspect === 'free') return undefined;
  const pixels = aspect === 'original' ? shownW / shownH : (RATIOS[aspect] ?? 1);
  return pixels / (shownW / shownH);
}

/** The largest crop of ratio `a` inside the picture, centred where `around` was centred. */
export function fitShape(around: Rect, a: number | undefined): Rect {
  if (a === undefined) return around;
  const w = a >= 1 ? 1 : a;
  const h = a >= 1 ? 1 / a : 1;
  const cx = around.x + around.w / 2;
  const cy = around.y + around.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/** The crop moved by (dx, dy), kept inside the picture. */
export function move(r: Rect, dx: number, dy: number): Rect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}

/**
 * The crop with one handle dragged by (dx, dy). The opposite edge stays; an axis the handle does not move stays
 * centred. `a` keeps the shape; `minW`/`minH` keep the crop large enough to hold and see.
 */
export function resize(
  r: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  a: number | undefined,
  minW: number,
  minH: number,
): Rect {
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  const ax = sx > 0 ? r.x : sx < 0 ? r.x + r.w : r.x + r.w / 2;
  const ay = sy > 0 ? r.y : sy < 0 ? r.y + r.h : r.y + r.h / 2;
  const roomX = sx > 0 ? 1 - ax : sx < 0 ? ax : 2 * Math.min(ax, 1 - ax);
  const roomY = sy > 0 ? 1 - ay : sy < 0 ? ay : 2 * Math.min(ay, 1 - ay);
  let w = sx ? r.w + sx * dx : r.w;
  let h = sy ? r.h + sy * dy : r.h;
  if (a !== undefined) {
    if (sx && sy) w = Math.max(w, h * a);
    else if (sy) w = h * a;
    w = Math.min(Math.max(w, minW, minH * a), roomX, roomY * a);
    h = w / a;
  } else {
    w = clamp(w, Math.min(minW, roomX), roomX);
    h = clamp(h, Math.min(minH, roomY), roomY);
  }
  const x = sx > 0 ? ax : sx < 0 ? ax - w : ax - w / 2;
  const y = sy > 0 ? ay : sy < 0 ? ay - h : ay - h / 2;
  return { x, y, w, h };
}

/** A quarter turn to the left: the crop turns with the picture, so it keeps framing the same part. */
export function turnLeft(edit: Edit): Edit {
  const c = edit.crop;
  // Mirroring after turning: a left turn of the mirrored picture is a right turn of the one underneath.
  const turns = (edit.turns + (edit.flip ? 3 : 1)) % 4;
  return { ...edit, turns, crop: { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w } };
}

/** Mirrored left to right: the crop mirrors with the picture. */
export function mirror(edit: Edit): Edit {
  const c = edit.crop;
  return { ...edit, flip: !edit.flip, crop: { ...c, x: 1 - c.x - c.w } };
}

/** The edited copy's size in pixels: the crop of the shown picture, scaled down only to fit `most` pixels. */
export function outputSize(
  width: number,
  height: number,
  edit: Edit,
  most = MOST_PIXELS,
): { w: number; h: number; scale: number } {
  const [sw, sh] = shownSize(width, height, edit.turns);
  const cw = edit.crop.w * sw;
  const ch = edit.crop.h * sh;
  const scale = Math.min(1, Math.sqrt(most / Math.max(cw * ch, 1)));
  const side = scale < 1 ? Math.floor : Math.round; // rounding up could pass the limit
  return { w: Math.max(1, side(cw * scale)), h: Math.max(1, side(ch * scale)), scale };
}
