// The picture all clouds are cut from, worked out once: no image file. It repeats without a seam. Red: heaps with round
// tops. Green: small round lumps, for their edges. Blue: long streaks. Alpha: rows of ripples.

import { clouds, nearestPoints } from './surfacePictures';

const SEED = 4171;

export function cloudShapes(pixels: number): Uint8Array<ArrayBuffer> {
  const numbers = new Uint8Array(pixels * pixels * 4);
  // Round lumps: 1 in the middle of each, 0 between them.
  const lumps = (u: number, v: number, across: number, seed: number) => 1 - Math.min(1, nearestPoints(u, v, across, seed)[0]);
  const stretch = (value: number, lowest: number, highest: number) => Math.max(0, Math.min(1, (value - lowest) / (highest - lowest)));
  for (let row = 0; row < pixels; row++) {
    for (let column = 0; column < pixels; column++) {
      const [u, v] = [column / pixels, row / pixels];
      const fine = lumps(u, v, 16, SEED + 1) * 0.6 + lumps(u, v, 32, SEED + 2) * 0.4;
      const heaps = clouds(u, v, 5, 5, SEED) * 0.74 + (lumps(u, v, 9, SEED + 3) * 0.6 + fine * 0.4) * 0.26;
      const streaks = clouds(u, v, 3, 14, SEED + 20);
      const wave = Math.sin((v * 18 + clouds(u, v, 5, 5, SEED + 40) * 5) * 2 * Math.PI) * 0.5 + 0.5;
      const ripples = wave * 0.25 + lumps(u, v, 20, SEED + 5) * 0.4 + clouds(u, v, 8, 8, SEED + 60) * 0.35;
      const place = (row * pixels + column) * 4;
      numbers[place] = stretch(heaps, 0.25, 0.75) * 255;
      numbers[place + 1] = stretch(fine, 0.15, 0.75) * 255;
      numbers[place + 2] = stretch(streaks, 0.25, 0.75) * 255;
      numbers[place + 3] = ripples * 255;
    }
  }
  return numbers;
}
