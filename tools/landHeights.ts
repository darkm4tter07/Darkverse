// Works out how high the streets of the whole city lie, from radar heights that include the houses (data/sources/terrain/).
// The detailed map and the city round it both use it, so the land runs on across the border between them.

import type * as z from 'zod';
import { character, generationRules, parseDataFile } from '../src/config/worldConfig';
import { terrainSourceSchema } from '../src/schema/realitySchemas';
import type { Terrain } from '../src/schema/mapOutputSchemas';
import { HeightNet } from '../src/world/heightNet';
import { toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { DATA_FILES, readJson } from './dataFiles';

const rules = generationRules.terrain;

export interface Land {
  terrain: Terrain;
  /** How high the water of canals, rivers and ponds stands, on a wider net: level from bank to bank, and everywhere below the land beside it. */
  waterLevels: Terrain;
  radarHeightAt: (spot: WorldPoint) => number | null;
}

/** For every square of a picture of heights the one that is higher than `share` of all those within `reach` squares. */
function heightsRankedAround(heights: ArrayLike<number>, columns: number, rows: number, reach: number, share: number): Float32Array {
  const ranked = new Float32Array(columns * rows);
  const around: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      around.length = 0;
      for (let near = Math.max(0, row - reach); near <= Math.min(rows - 1, row + reach); near++) {
        for (let beside = Math.max(0, column - reach); beside <= Math.min(columns - 1, column + reach); beside++) around.push(heights[near * columns + beside]);
      }
      around.sort((one, other) => one - other);
      ranked[row * columns + column] = around[Math.min(around.length - 1, Math.floor(around.length * share))];
    }
  }
  return ranked;
}

export async function estimateLand(): Promise<Land> {
  const source = parseDataFile(DATA_FILES.terrain, terrainSourceSchema, await readJson(DATA_FILES.terrain));
  const northWest = toWorld(source.north, source.west);
  const southEast = toWorld(source.north - source.rows * source.degreesPerRow, source.west + source.columns * source.degreesPerColumn);
  const [columnMetres, rowMetres] = [(southEast.x - northWest.x) / source.columns, (southEast.z - northWest.z) / source.rows];

  // First down to the lowest heights nearby, which are streets and open plots, then up again to the highest of those:
  // houses and trees are gone, but a slope or the edge of a canal is still where it was.
  const reach = Math.round(rules.housesNarrowerThanMetres / 2 / rowMetres);
  const lowest = heightsRankedAround(source.heightsMetres, source.columns, source.rows, reach, rules.lowestShare);
  const streets = heightsRankedAround(lowest, source.columns, source.rows, reach, 1 - rules.lowestShare);

  /** A net over the whole city whose points are the blended heights around them. `middleOfSquare`: where in its square each of those was measured, 0.5 = in the middle, 0 = at the corner. */
  const blendedNet = (heightAt: (column: number, row: number) => number, squareColumns: number, squareRows: number, squareEast: number, squareSouth: number, middleOfSquare: number, stepMetres: number, blendMetres: number): Terrain => {
    const columns = Math.floor((southEast.x - northWest.x) / stepMetres) + 1;
    const rows = Math.floor((southEast.z - northWest.z) / stepMetres) + 1;
    const [reachColumns, reachRows] = [Math.ceil((blendMetres * 3) / squareEast), Math.ceil((blendMetres * 3) / squareSouth)];
    const heightsMetres: number[] = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [across, down] = [(column * stepMetres) / squareEast - middleOfSquare, (row * stepMetres) / squareSouth - middleOfSquare];
        let [sum, weights] = [0, 0];
        for (let near = Math.max(0, Math.round(down) - reachRows); near <= Math.min(squareRows - 1, Math.round(down) + reachRows); near++) {
          for (let beside = Math.max(0, Math.round(across) - reachColumns); beside <= Math.min(squareColumns - 1, Math.round(across) + reachColumns); beside++) {
            const weight = Math.exp(-(((beside - across) * squareEast) ** 2 + ((near - down) * squareSouth) ** 2) / (2 * blendMetres ** 2));
            sum += heightAt(beside, near) * weight;
            weights += weight;
          }
        }
        heightsMetres.push(sum / weights);
      }
    }
    return { west: northWest.x, north: northWest.z, stepMetres, columns, rows, heightsMetres };
  };
  const land = blendedNet((column, row) => streets[row * source.columns + column], source.columns, source.rows, columnMetres, rowMetres, 0.5, rules.netEveryMetres, rules.smoothOverMetres);

  const level = rules.waterLevel;
  const lowLand = heightsRankedAround(land.heightsMetres, land.columns, land.rows, Math.round(level.lowestWithinMetres / rules.netEveryMetres), 0);
  const waterLevels = blendedNet((column, row) => lowLand[row * land.columns + column], land.columns, land.rows, land.stepMetres, land.stepMetres, 0, level.netEveryMetres, level.smoothOverMetres);

  const start = toWorld(character.spawn.lat, character.spawn.lon);
  const startMetres = new HeightNet(land).at(start.x, start.z);
  const fromStart = (net: Terrain): Terrain => ({ ...net, heightsMetres: net.heightsMetres.map((heightMetres) => Math.round((heightMetres - startMetres) * 10) / 10) });
  return { terrain: fromStart(land), waterLevels: fromStart(waterLevels), radarHeightAt: radarHeights(source, startMetres) };
}

/** What the radar saw at a spot, roofs and trees included, counted from the street where the player starts; null outside its picture. */
function radarHeights({ west, north, degreesPerColumn, degreesPerRow, columns, rows, heightsMetres }: z.infer<typeof terrainSourceSchema>, startMetres: number): Land['radarHeightAt'] {
  return ({ x, z: south }) => {
    const { lat, lon } = toLatLon(x, south);
    const [column, row] = [Math.floor((lon - west) / degreesPerColumn), Math.floor((north - lat) / degreesPerRow)];
    return column < 0 || row < 0 || column >= columns || row >= rows ? null : heightsMetres[row * columns + column] - startMetres;
  };
}
