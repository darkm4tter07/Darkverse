// What the two halves of the outer map's builder share: build-outer-area.ts prepares and finishes, and runs
// build-outer-district.ts for every district in between.

import { mapArea } from '../src/config/worldConfig';
import type { OuterOverview } from '../src/schema/outerSchemas';
import type { Bounds } from '../src/world/mapBounds';
import { boxOfDistrict, districtKeyAt, districtSizeMetres, tileSizeMetres } from '../src/world/outerPlaces';
import { toWorld, type WorldPoint } from '../src/world/projection';
import { DATA_FILES } from './dataFiles';
import type { OuterWay } from './download-outer-roads';

const { box } = mapArea.outerArea;
const [southWest, northEast] = [toWorld(box.south, box.west), toWorld(box.north, box.east)];
/** Whole tiles only, or the player would come to an edge with half a street. */
export const cityBounds: Bounds = {
  minX: Math.ceil(southWest.x / tileSizeMetres) * tileSizeMetres,
  maxX: Math.floor(northEast.x / tileSizeMetres) * tileSizeMetres,
  minZ: Math.ceil(northEast.z / tileSizeMetres) * tileSizeMetres,
  maxZ: Math.floor(southWest.z / tileSizeMetres) * tileSizeMetres,
};

export const isIn = (area: Bounds, { x, z }: WorldPoint) => x >= area.minX && x < area.maxX && z >= area.minZ && z < area.maxZ;
export const widened = ({ minX, maxX, minZ, maxZ }: Bounds, metres: number): Bounds => ({ minX: minX - metres, maxX: maxX + metres, minZ: minZ - metres, maxZ: maxZ + metres });
export const doTouch = (one: Bounds, other: Bounds) => one.minX < other.maxX && one.maxX > other.minX && one.minZ < other.maxZ && one.maxZ > other.minZ;
export const inCity = (area: Bounds): Bounds => ({ minX: Math.max(area.minX, cityBounds.minX), maxX: Math.min(area.maxX, cityBounds.maxX), minZ: Math.max(area.minZ, cityBounds.minZ), maxZ: Math.min(area.maxZ, cityBounds.maxZ) });

const ON_THE_BORDER_METRES = 0.05;
const originOfDistricts = boxOfDistrict(districtKeyAt(0, 0));
/** Whether two districts of the city meet there. */
export function isOnDistrictBorder(spot: WorldPoint): boolean {
  if (!isIn(widened(cityBounds, -ON_THE_BORDER_METRES * 2), spot)) return false;
  return [spot.x - originOfDistricts.minX, spot.z - originOfDistricts.minZ].some((metres) => Math.abs(metres - Math.round(metres / districtSizeMetres) * districtSizeMetres) < ON_THE_BORDER_METRES);
}

/** What a district gets of the roads and railways of OpenStreetMap: those that come near it, with a point wherever they cross a border. */
export interface DistrictExtract {
  ways: OuterWay[];
  /** [id of the road, metres], the same in every district. */
  widths: Array<[number, number]>;
}

/** What a district knows that goes into the files of the whole city. */
export interface DistrictPart {
  overview: OuterOverview;
  tileKeys: string[];
  /** The kind of ground of each chunk: [column, row, kind]. */
  farCover: Array<[number, number, number]>;
  /** For the report at the end. */
  counts: Record<string, number>;
}

export const extractFile = (districtKey: string) => `${DATA_FILES.outerWorkingFolder}/${districtKey}-roads.json`;
export const partFile = (districtKey: string) => `${DATA_FILES.outerWorkingFolder}/${districtKey}-part.json`;
export const districtOutputFile = (districtKey: string) => `${DATA_FILES.outerOutputFolder}/district_${districtKey}.json`;
