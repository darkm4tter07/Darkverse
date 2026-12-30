// Works out how high the streets of the whole city lie, from radar heights that include the houses (data/sources/terrain/).
// The detailed map and the city round it both use it, so the land runs on across the border between them.

import type * as z from 'zod';
import { character, generationRules, landmarks, parseDataFile } from '../src/config/worldConfig';
import { terrainSourceSchema } from '../src/schema/realitySchemas';
import type { Terrain } from '../src/schema/mapOutputSchemas';
import { easeInOut } from '../src/world/geometry';
import { HeightNet, netOver } from '../src/world/heightNet';
import type { Bounds } from '../src/world/mapBounds';
import { toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { directionOfHeading } from '../src/world/viewAngles';
import { DATA_FILES, readJson } from './dataFiles';
import { unpackHeights } from './packedHeights';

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

/** How far beyond a spot the heights that decide about it can lie. */
const LOOKS_BEYOND_METRES = rules.housesNarrowerThanMetres * 2 + rules.smoothOverMetres * 3 + rules.waterLevel.lowestWithinMetres + rules.waterLevel.smoothOverMetres * 3;
/** Round where the player starts, to count all heights from there. */
const ROUND_THE_START_METRES = 200;

/** `box`: the part of the city wanted; its points lie where they would in a net over all of it. */
export async function estimateLand(box: Bounds): Promise<Land> {
  const source = parseDataFile(DATA_FILES.terrain, terrainSourceSchema, await readJson(DATA_FILES.terrain));
  const heights = unpackHeights(source.packedHeights);
  const start = toWorld(character.spawn.lat, character.spawn.lon);
  const roundTheStart = { minX: start.x - ROUND_THE_START_METRES, maxX: start.x + ROUND_THE_START_METRES, minZ: start.z - ROUND_THE_START_METRES, maxZ: start.z + ROUND_THE_START_METRES };
  const startMetres = new HeightNet(landIn(roundTheStart, source, heights).terrain).at(start.x, start.z);
  const { terrain, waterLevels } = landIn(box, source, heights);
  levelFamousPlaces(terrain, source, heights);
  const fromStart = (net: Terrain): Terrain => ({ ...net, heightsMetres: net.heightsMetres.map((heightMetres) => Math.round((heightMetres - startMetres) * 10) / 10) });
  return { terrain: fromStart(terrain), waterLevels: fromStart(waterLevels), radarHeightAt: radarHeights(source, heights, startMetres) };
}

/** The ground of a famous place is level: its floors and stairs are. Round it the land goes back to its own height. */
function levelFamousPlaces(net: Terrain, source: HeightPicture, decimetres: Int16Array): void {
  const { places, levelOutMetres } = landmarks.famousPlaces;
  // Between its points the net bends smoothly, each point counting two steps far.
  const levelToMetres = net.stepMetres * 2;
  for (const { lat, lon, headingDegrees, groundMetres: [alongMetres, acrossMetres] } of places) {
    const middle = toWorld(lat, lon);
    const reachMetres = Math.hypot(alongMetres, acrossMetres) / 2 + levelToMetres + levelOutMetres;
    if (middle.x + reachMetres < net.west || middle.x - reachMetres > net.west + net.columns * net.stepMetres || middle.z + reachMetres < net.north || middle.z - reachMetres > net.north + net.rows * net.stepMetres) continue;
    const roundIt = { minX: middle.x - net.stepMetres * 4, maxX: middle.x + net.stepMetres * 4, minZ: middle.z - net.stepMetres * 4, maxZ: middle.z + net.stepMetres * 4 };
    const levelMetres = new HeightNet(landIn(roundIt, source, decimetres).terrain).at(middle.x, middle.z);
    const along = directionOfHeading(headingDegrees);
    net.heightsMetres.forEach((heightMetres, index) => {
      const [east, south] = [net.west + (index % net.columns) * net.stepMetres - middle.x, net.north + Math.floor(index / net.columns) * net.stepMetres - middle.z];
      const beyond = Math.hypot(Math.max(0, Math.abs(east * along.x + south * along.z) - alongMetres / 2), Math.max(0, Math.abs(south * along.x - east * along.z) - acrossMetres / 2));
      const share = 1 - easeInOut((beyond - levelToMetres) / levelOutMetres);
      net.heightsMetres[index] = heightMetres + (levelMetres - heightMetres) * share;
    });
  }
}

type HeightPicture = Omit<z.infer<typeof terrainSourceSchema>, 'packedHeights' | 'source'>;

function landIn(box: Bounds, picture: HeightPicture, decimetres: Int16Array): Pick<Land, 'terrain' | 'waterLevels'> {
  const northWest = toWorld(picture.north, picture.west);
  const southEast = toWorld(picture.north - picture.rows * picture.degreesPerRow, picture.west + picture.columns * picture.degreesPerColumn);
  const [columnMetres, rowMetres] = [(southEast.x - northWest.x) / picture.columns, (southEast.z - northWest.z) / picture.rows];

  // Only the part of the picture that matters here.
  const [firstColumn, firstRow] = [Math.max(0, Math.floor((box.minX - LOOKS_BEYOND_METRES - northWest.x) / columnMetres)), Math.max(0, Math.floor((box.minZ - LOOKS_BEYOND_METRES - northWest.z) / rowMetres))];
  const columns = Math.min(picture.columns, Math.ceil((box.maxX + LOOKS_BEYOND_METRES - northWest.x) / columnMetres)) - firstColumn;
  const rows = Math.min(picture.rows, Math.ceil((box.maxZ + LOOKS_BEYOND_METRES - northWest.z) / rowMetres)) - firstRow;
  const heights = Float32Array.from({ length: columns * rows }, (_, index) => decimetres[(firstRow + Math.floor(index / columns)) * picture.columns + firstColumn + (index % columns)] / 10);
  const corner = { x: northWest.x + firstColumn * columnMetres, z: northWest.z + firstRow * rowMetres };

  // First down to the lowest heights nearby, which are streets and open plots, then up again to the highest of those:
  // houses and trees are gone, but a slope or the edge of a canal is still where it was.
  const reach = Math.round(rules.housesNarrowerThanMetres / 2 / rowMetres);
  const lowest = heightsRankedAround(heights, columns, rows, reach, rules.lowestShare);
  const streets = heightsRankedAround(lowest, columns, rows, reach, 1 - rules.lowestShare);

  /** A net over a box whose points are the blended heights around them. `squares`: where the first of those was measured and how far apart they are. */
  const blendedNet = (heightsThere: ArrayLike<number>, squares: { x: number; z: number; eastMetres: number; southMetres: number; columns: number; rows: number }, netBox: Bounds, stepMetres: number, blendMetres: number): Terrain => {
    const net = netOver(netBox, stepMetres);
    const [reachColumns, reachRows] = [Math.ceil((blendMetres * 3) / squares.eastMetres), Math.ceil((blendMetres * 3) / squares.southMetres)];
    const heightsMetres: number[] = [];
    for (let row = 0; row < net.rows; row++) {
      for (let column = 0; column < net.columns; column++) {
        const [across, down] = [(net.west + column * stepMetres - squares.x) / squares.eastMetres, (net.north + row * stepMetres - squares.z) / squares.southMetres];
        const [middleColumn, middleRow] = [Math.max(0, Math.min(squares.columns - 1, Math.round(across))), Math.max(0, Math.min(squares.rows - 1, Math.round(down)))];
        let [sum, weights] = [0, 0];
        for (let near = Math.max(0, middleRow - reachRows); near <= Math.min(squares.rows - 1, middleRow + reachRows); near++) {
          for (let beside = Math.max(0, middleColumn - reachColumns); beside <= Math.min(squares.columns - 1, middleColumn + reachColumns); beside++) {
            const weight = Math.exp(-(((beside - across) * squares.eastMetres) ** 2 + ((near - down) * squares.southMetres) ** 2) / (2 * blendMetres ** 2));
            sum += heightsThere[near * squares.columns + beside] * weight;
            weights += weight;
          }
        }
        heightsMetres.push(sum / weights);
      }
    }
    return { ...net, heightsMetres };
  };
  const wider = (metres: number): Bounds => ({ minX: box.minX - metres, maxX: box.maxX + metres, minZ: box.minZ - metres, maxZ: box.maxZ + metres });
  const inPicture = { x: corner.x + columnMetres / 2, z: corner.z + rowMetres / 2, eastMetres: columnMetres, southMetres: rowMetres, columns, rows };
  const terrain = blendedNet(streets, inPicture, box, rules.netEveryMetres, rules.smoothOverMetres);

  const level = rules.waterLevel;
  const land = blendedNet(streets, inPicture, wider(level.lowestWithinMetres + level.smoothOverMetres * 3), rules.netEveryMetres, rules.smoothOverMetres);
  const lowLand = heightsRankedAround(land.heightsMetres, land.columns, land.rows, Math.round(level.lowestWithinMetres / rules.netEveryMetres), 0);
  const waterLevels = blendedNet(lowLand, { x: land.west, z: land.north, eastMetres: land.stepMetres, southMetres: land.stepMetres, columns: land.columns, rows: land.rows }, box, level.netEveryMetres, level.smoothOverMetres);
  return { terrain, waterLevels };
}

/** The part of a net that lies in a box. */
export function partOfNet(net: Terrain, box: Bounds): Terrain {
  const part = netOver(box, net.stepMetres);
  const [firstColumn, firstRow] = [Math.max(0, (part.west - net.west) / net.stepMetres), Math.max(0, (part.north - net.north) / net.stepMetres)];
  const columns = Math.min(net.columns, (part.west - net.west) / net.stepMetres + part.columns) - firstColumn;
  const rows = Math.min(net.rows, (part.north - net.north) / net.stepMetres + part.rows) - firstRow;
  const heightsMetres = Array.from({ length: columns * rows }, (_, index) => net.heightsMetres[(firstRow + Math.floor(index / columns)) * net.columns + firstColumn + (index % columns)]);
  return { west: net.west + firstColumn * net.stepMetres, north: net.north + firstRow * net.stepMetres, stepMetres: net.stepMetres, columns, rows, heightsMetres };
}

/** What the radar saw at a spot, roofs and trees included, counted from the street where the player starts; null outside its picture. */
function radarHeights({ west, north, degreesPerColumn, degreesPerRow, columns, rows }: HeightPicture, decimetres: Int16Array, startMetres: number): Land['radarHeightAt'] {
  return ({ x, z: south }) => {
    const { lat, lon } = toLatLon(x, south);
    const [column, row] = [Math.floor((lon - west) / degreesPerColumn), Math.floor((north - lat) / degreesPerRow)];
    return column < 0 || row < 0 || column >= columns || row >= rows ? null : decimetres[row * columns + column] / 10 - startMetres;
  };
}
