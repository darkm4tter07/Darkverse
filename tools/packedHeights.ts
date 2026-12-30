// Millions of heights in a small file: each as its difference from the one before it, in decimetres, gzipped.

import { gunzipSync, gzipSync } from 'node:zlib';

export function packHeights(decimetres: Int16Array): string {
  const changes = decimetres.map((height, index) => height - (decimetres[index - 1] ?? 0));
  return gzipSync(Buffer.from(changes.buffer), { level: 9 }).toString('base64');
}

export function unpackHeights(packed: string): Int16Array {
  const bytes = gunzipSync(Buffer.from(packed, 'base64'));
  const heights = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  for (let index = 1; index < heights.length; index++) heights[index] += heights[index - 1];
  return heights;
}
