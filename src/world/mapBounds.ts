import type { MapManifest } from '../schema/mapOutputSchemas';
import type { WorldPoint } from './projection';

export type Bounds = MapManifest['bounds'];

export const isWithin = (bounds: Bounds, { x, z }: WorldPoint): boolean => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;

/** Whether any of a chunk lies in these bounds. */
export function chunkReachesInto(chunkKey: string, chunkSizeMetres: number, bounds: Bounds): boolean {
  const [column, row] = chunkKey.split('_').map(Number);
  return (column + 1) * chunkSizeMetres > bounds.minX && column * chunkSizeMetres < bounds.maxX && (row + 1) * chunkSizeMetres > bounds.minZ && row * chunkSizeMetres < bounds.maxZ;
}

/** Whether a chunk lies wholly in these bounds. */
export function chunkIsWholeIn(chunkKey: string, chunkSizeMetres: number, bounds: Bounds): boolean {
  const [column, row] = chunkKey.split('_').map(Number);
  return column * chunkSizeMetres >= bounds.minX && (column + 1) * chunkSizeMetres <= bounds.maxX && row * chunkSizeMetres >= bounds.minZ && (row + 1) * chunkSizeMetres <= bounds.maxZ;
}

/** The parts of a line (flat [x, z, ...]) that lie in these bounds, cut off exactly at the edge. */
export function partsWithin(points: number[], { minX, maxX, minZ, maxZ }: Bounds): number[][] {
  const parts: number[][] = [];
  for (let index = 0; index + 3 < points.length; index += 2) {
    const [fromX, fromZ, toX, toZ] = points.slice(index, index + 4);
    // How far along this straight piece the line comes in and goes out again.
    let [comesIn, goesOut] = [0, 1];
    for (const [from, to, least, most] of [[fromX, toX, minX, maxX], [fromZ, toZ, minZ, maxZ]]) {
      if (from === to) {
        if (from < least || from > most) goesOut = -1;
        continue;
      }
      const [atLeast, atMost] = [(least - from) / (to - from), (most - from) / (to - from)];
      comesIn = Math.max(comesIn, Math.min(atLeast, atMost));
      goesOut = Math.min(goesOut, Math.max(atLeast, atMost));
    }
    if (comesIn >= goesOut) continue;
    const spotAt = (share: number) => [fromX + (toX - fromX) * share, fromZ + (toZ - fromZ) * share];
    if (comesIn > 0 || parts.length === 0) parts.push(spotAt(comesIn));
    parts.at(-1)!.push(...spotAt(goesOut));
  }
  return parts;
}
