// Works out the pictures behind every kind of surface (tar, plaster, cloth, bark...) from the recipes in
// data/config/surfaces.json: no image files. Each picture repeats without a seam. Its four channels are
// which way the surface leans (red, green), how high it stands (blue) and how light it is (alpha).

import type { surfaces } from '../config/worldConfig';
import { hashText } from './seededRandom';

/** What to draw. Handed over rather than read here, so the worker does not load the whole of the game's data. */
export type PictureOrder = Pick<typeof surfaces, 'picturePixels' | 'kinds'>;
type PicturePart = PictureOrder['kinds'][string]['picture'][number];

/** The same pseudo-random number, 0 to 1, for the same three whole numbers. */
function scatter(column: number, row: number, seed: number): number {
  let mixed = Math.imul(column, 374761393) ^ Math.imul(row, 668265263) ^ Math.imul(seed, 2246822519);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1274126177);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
}
const wrap = (place: number, size: number) => ((place % size) + size) % size;
const smooth = (share: number) => share * share * (3 - 2 * share);

/** Soft hills, `across` by `down` of them, that join up at the edges. */
function hills(u: number, v: number, across: number, down: number, seed: number): number {
  const [x, y] = [u * across, v * down];
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const [shareX, shareY] = [smooth(x - column), smooth(y - row)];
  const at = (right: number, below: number) => scatter(wrap(column + right, across), wrap(row + below, down), seed);
  return (at(0, 0) * (1 - shareX) + at(1, 0) * shareX) * (1 - shareY) + (at(0, 1) * (1 - shareX) + at(1, 1) * shareX) * shareY;
}

/** Big hills with smaller ones on them. */
export function clouds(u: number, v: number, across: number, down: number, seed: number): number {
  let sum = 0;
  let weight = 0.5;
  for (let layer = 0; layer < 4; layer++, weight /= 2) sum += hills(u, v, across << layer, down << layer, seed + layer) * weight;
  return sum / 0.9375;
}

/** How far to the nearest and the second nearest of `across` × `across` scattered points, in point spacings. */
export function nearestPoints(u: number, v: number, across: number, seed: number): [number, number] {
  const [x, y] = [u * across, v * across];
  const [column, row] = [Math.floor(x), Math.floor(y)];
  let nearest = 9;
  let second = 9;
  for (let below = -1; below <= 1; below++) {
    for (let right = -1; right <= 1; right++) {
      const [pointColumn, pointRow] = [wrap(column + right, across), wrap(row + below, across)];
      const distance = Math.hypot(column + right + scatter(pointColumn, pointRow, seed) - x, row + below + scatter(pointColumn, pointRow, seed + 1) - y);
      if (distance < nearest) [nearest, second] = [distance, nearest];
      else if (distance < second) second = distance;
    }
  }
  return [nearest, second];
}

/** One part of a recipe at a spot of the picture, 0 to 1. `v` runs up on a wall. */
function patternAt(part: PicturePart, u: number, v: number, seed: number): number {
  const { across } = part;
  switch (part.pattern) {
    case 'clouds':
      return clouds(u, v, across, across, seed);
    case 'grains':
      return hills(u, v, across, across, seed);
    case 'cells':
      return Math.min(1, nearestPoints(u, v, across, seed)[0]);
    case 'cracks': {
      const [nearest, second] = nearestPoints(u + (clouds(u, v, 6, 6, seed + 9) - 0.5) * 0.12, v + (clouds(u, v, 6, 6, seed + 19) - 0.5) * 0.12, across, seed);
      return 1 - Math.min(1, (second - nearest) / 0.05);
    }
    case 'weave':
      return 0.5 + 0.25 * (Math.sin(u * across * 2 * Math.PI) * Math.sign(Math.sin(v * across * Math.PI)) + Math.sin(v * across * 2 * Math.PI));
    case 'folds':
      // Waves that wander: cloth hanging or pulled tight.
      return 0.5 + 0.5 * Math.sin((u * across + clouds(u, v, 3, 2, seed) * 2.2) * 2 * Math.PI) * (0.35 + 0.65 * hills(u, v, across, 2, seed + 5));
    case 'ridges':
      return clouds(u, v, across, Math.max(1, Math.round(across / 7)), seed);
    case 'scratches':
      return Math.pow(hills(u, v, across * 3, 3, seed), 7);
    case 'blocks':
    case 'slabs': {
      const JOINT = 0.035;
      const row = Math.floor(v * across);
      // Blocks are twice as long as high, every other row half a block further on.
      const stonesInRow = part.pattern === 'blocks' ? across / 2 : across;
      const place = u * stonesInRow + (part.pattern === 'blocks' && row % 2 === 1 ? 0.5 : 0);
      const [alongStone, upStone] = [place - Math.floor(place), v * across - row];
      const jointAlong = part.pattern === 'blocks' ? JOINT / 2 : JOINT;
      const isJoint = alongStone < jointAlong || alongStone > 1 - jointAlong || upStone < JOINT || upStone > 1 - JOINT;
      return isJoint ? 0 : 0.65 + 0.35 * scatter(wrap(Math.floor(place), stonesInRow), row, seed);
    }
  }
}

export interface DrawnSurfaces {
  /** One picture per kind of surface, in the order of surfaces.json, one after the other. */
  numbers: Uint8Array<ArrayBuffer>;
  /** For each kind, what its picture's full red or green stands for: metres up per metre along. */
  steepest: number[];
}

export function drawSurfacePictures({ picturePixels: pixels, kinds: kindsByName }: PictureOrder): DrawnSurfaces {
  const kinds = Object.entries(kindsByName);
  const numbers = new Uint8Array(pixels * pixels * 4 * kinds.length);
  const heights = new Float32Array(pixels * pixels);
  const shades = new Float32Array(pixels * pixels);
  const steepest = kinds.map(([name, kind], layer) => {
    heights.fill(0);
    shades.fill(0);
    kind.picture.forEach((part, partIndex) => {
      const seed = hashText(`${name}:${partIndex}`) % 100000;
      for (let row = 0; row < pixels; row++) {
        for (let column = 0; column < pixels; column++) {
          const amount = patternAt(part, column / pixels, row / pixels, seed) * part.strength;
          if (part.into !== 'shade') heights[row * pixels + column] += amount;
          if (part.into !== 'height') shades[row * pixels + column] += amount;
        }
      }
    });
    for (const values of [heights, shades]) spreadFromZeroToOne(values);

    // How far it rises from one dot to the next; the steepest few are capped so all others keep their detail.
    const riseTo = (row: number, column: number, down: number, right: number) =>
      (heights[wrap(row + down, pixels) * pixels + wrap(column + right, pixels)] - heights[wrap(row - down, pixels) * pixels + wrap(column - right, pixels)]) / 2;
    let sumOfSquares = 0;
    for (let row = 0; row < pixels; row++) for (let column = 0; column < pixels; column++) sumOfSquares += riseTo(row, column, 0, 1) ** 2 + riseTo(row, column, 1, 0) ** 2;
    const steepestRise = Math.max(1e-6, 3 * Math.sqrt(sumOfSquares / (pixels * pixels * 2)));
    const asByte = (share: number) => Math.round(Math.max(0, Math.min(1, share)) * 255);
    for (let row = 0; row < pixels; row++) {
      for (let column = 0; column < pixels; column++) {
        const dot = row * pixels + column;
        numbers.set(
          [asByte(0.5 + riseTo(row, column, 0, 1) / steepestRise / 2), asByte(0.5 + riseTo(row, column, 1, 0) / steepestRise / 2), asByte(heights[dot]), asByte(shades[dot])],
          (layer * pixels * pixels + dot) * 4,
        );
      }
    }
    return (steepestRise * pixels * kind.bumpMetres) / kind.tileMetres;
  });

  return { numbers, steepest };
}

function spreadFromZeroToOne(values: Float32Array): void {
  let lowest = Infinity;
  let highest = -Infinity;
  for (const value of values) {
    lowest = Math.min(lowest, value);
    highest = Math.max(highest, value);
  }
  const spread = Math.max(1e-6, highest - lowest);
  for (let index = 0; index < values.length; index++) values[index] = (values[index] - lowest) / spread;
}
