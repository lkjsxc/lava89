import { expect, it } from 'vitest';
import {
  fitShape,
  fractionRatio,
  fresh,
  mirror,
  move,
  outputSize,
  resize,
  turnLeft,
  untouched,
} from '../src/views/image-edit-geometry.ts';
import { copyName, copyType } from '../src/views/image-edit-render.ts';

const near = (a: object, b: object) =>
  Object.entries(b).forEach(([k, v]) => expect((a as Record<string, number>)[k]).toBeCloseTo(v, 6));

it('crops a 4000 × 3000 photo to a square, a 4:5 portrait and 16:9 in its pixels', () => {
  const square = fitShape({ x: 0, y: 0, w: 1, h: 1 }, fractionRatio('square', 4000, 3000));
  near(square, { x: 0.125, y: 0, w: 0.75, h: 1 });
  expect(outputSize(4000, 3000, { ...fresh(), crop: square })).toMatchObject({ w: 3000, h: 3000 });
  const portrait = fitShape(square, fractionRatio('portrait', 4000, 3000));
  expect(outputSize(4000, 3000, { ...fresh(), crop: portrait })).toMatchObject({
    w: 2400,
    h: 3000,
  });
  const wide = fitShape(square, fractionRatio('wide', 4000, 3000));
  expect(outputSize(4000, 3000, { ...fresh(), crop: wide })).toMatchObject({ w: 4000, h: 2250 });
  expect(fractionRatio('free', 4000, 3000)).toBeUndefined();
  expect(fractionRatio('original', 4000, 3000)).toBe(1);
});

it('keeps a moved or resized crop inside the picture and above its smallest size', () => {
  const c = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  near(move(c, 0.9, -0.9), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  near(resize(c, 'se', 0.6, 0.1, undefined, 0.05, 0.05), { x: 0.2, y: 0.2, w: 0.8, h: 0.6 });
  near(resize(c, 'nw', 0.6, 0.6, undefined, 0.05, 0.05), { x: 0.65, y: 0.65, w: 0.05, h: 0.05 });
  near(resize(c, 'n', 0.3, -0.5, undefined, 0.05, 0.05), { x: 0.2, y: 0, w: 0.5, h: 0.7 });
  // A fixed shape: the dragged corner leads, the opposite one stays, and the room decides the size.
  near(resize(c, 'se', 0.6, 0, 1, 0.05, 0.05), { x: 0.2, y: 0.2, w: 0.8, h: 0.8 });
  near(resize(c, 'e', -0.3, 0, 2, 0.05, 0.05), { x: 0.2, y: 0.4, w: 0.2, h: 0.1 });
  near(resize(c, 'w', -0.6, 0, 1, 0.05, 0.05), { x: 0, y: 0.1, w: 0.7, h: 0.7 });
});

it('turns and mirrors the crop with the picture, so it frames the same part', () => {
  const start = { ...fresh(), crop: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } };
  const turned = turnLeft(start);
  expect(turned.turns).toBe(1);
  near(turned.crop, { x: 0.2, y: 0.6, w: 0.4, h: 0.3 });
  expect(outputSize(4000, 3000, turned)).toMatchObject({ w: 1200, h: 1200 });
  let round = start;
  for (let i = 0; i < 4; i++) round = turnLeft(round);
  near(round.crop, start.crop);
  expect(round.turns).toBe(0);
  const flipped = mirror(start);
  near(flipped.crop, { x: 0.6, y: 0.2, w: 0.3, h: 0.4 });
  // A left turn of the mirrored picture is a right turn underneath.
  expect(turnLeft(flipped).turns).toBe(3);
  expect(untouched(mirror(mirror(fresh())))).toBe(true);
  expect(untouched(turnLeft(fresh()))).toBe(false);
});

it('scales an edited copy down only past the largest canvas a phone allows', () => {
  expect(outputSize(1200, 800, fresh())).toEqual({ w: 1200, h: 800, scale: 1 });
  const big = outputSize(8000, 6000, fresh());
  expect(big.w * big.h).toBeLessThanOrEqual(4096 * 4096);
  expect(big.w / big.h).toBeCloseTo(4 / 3, 2);
});

it('writes the copy as the chosen format where a canvas can, named for what was written', () => {
  expect(copyType('image/png')).toBe('image/png');
  expect(copyType('image/webp')).toBe('image/webp');
  expect(copyType('image/jpeg')).toBe('image/jpeg');
  expect(copyName('IMG_0412.JPEG', 'image/jpeg')).toBe('IMG_0412.jpg');
  expect(copyName('shot.webp', 'image/png')).toBe('shot.png');
  expect(copyName('.png', 'image/png')).toBe('picture.png');
  expect(copyName('no-extension', 'image/jpeg')).toBe('no-extension.jpg');
});
