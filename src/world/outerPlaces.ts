// How places are written in the files of the outer area (src/schema/outerSchemas.ts), for the tool that writes them and the game that reads them.

import { mapArea } from '../config/worldConfig';
import type { WorldPoint } from './projection';

const DECIMETRES = 10;
export const { chunksPerTileSide } = mapArea.outerArea;
export const tileSizeMetres = chunksPerTileSide * mapArea.chunkSizeMetres;

export const tileKeyAt = (x: number, z: number): string => `${Math.floor(x / tileSizeMetres)}_${Math.floor(z / tileSizeMetres)}`;

/** The tile that holds this chunk. */
export function tileKeyOfChunk(chunkKey: string): string {
  const [column, row] = chunkKey.split('_').map(Number);
  return `${Math.floor(column / chunksPerTileSide)}_${Math.floor(row / chunksPerTileSide)}`;
}

/** Its north-west corner. */
export function cornerOfTile(tileKey: string): WorldPoint {
  const [column, row] = tileKey.split('_').map(Number);
  return { x: column * tileSizeMetres, z: row * tileSizeMetres };
}

export const toDecimetres = (metres: number): number => Math.round(metres * DECIMETRES);
export const toMetres = (decimetres: number): number => decimetres / DECIMETRES;

export function packLine(points: WorldPoint[], corner: WorldPoint): number[] {
  const packed: number[] = [];
  let [lastX, lastZ] = [0, 0];
  for (const point of points) {
    const [x, z] = [toDecimetres(point.x - corner.x), toDecimetres(point.z - corner.z)];
    packed.push(x - lastX, z - lastZ);
    [lastX, lastZ] = [x, z];
  }
  return packed;
}

/** Back to world metres, as a flat [x, z, x, z, ...] list. `from`: where in the list the line starts. */
export function unpackLine(packed: number[], corner: WorldPoint, from = 0): number[] {
  const flat: number[] = [];
  let [x, z] = [0, 0];
  for (let index = from; index < packed.length; index += 2) {
    x += packed[index];
    z += packed[index + 1];
    flat.push(corner.x + toMetres(x), corner.z + toMetres(z));
  }
  return flat;
}
