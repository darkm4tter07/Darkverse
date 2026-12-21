// Where the map tools read and write their files, and loaders for the files that
// aren't part of data/config/ (which src/config/worldConfig.ts loads).

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type * as z from 'zod';
import { parseDataFile } from '../src/config/worldConfig';
import { measuredRoadWidthsSchema, realityBuildingsSchema, realityRoadsSchema, realityZonesSchema } from '../src/schema/realitySchemas';

export const DATA_FILES = {
  osm: 'data/sources/osm/area.json',
  satelliteBuildings: 'data/sources/overture/buildings.json',
  landCover: 'data/sources/landcover/worldcover.json',
  realityRoads: 'data/reality/roads.json',
  realityBuildings: 'data/reality/buildings.json',
  realityZones: 'data/reality/zones.json',
  measuredRoadWidths: 'data/reality/measured-road-widths.json',
  areaSurvey: 'data/reality/area-survey.json',
  mapOutputFolder: 'public/chunks',
} as const;

export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** Reads and checks a data file; `fallback` is used when the file doesn't exist yet. */
async function readChecked<Schema extends z.ZodType>(path: string, schema: Schema, fallback: z.infer<Schema>): Promise<z.infer<Schema>> {
  if (!existsSync(path)) return fallback;
  return parseDataFile(path, schema, await readJson(path));
}

export async function readReality() {
  const roadsFile = await readChecked(DATA_FILES.realityRoads, realityRoadsSchema, { roads: [] });
  return {
    roads: roadsFile.roads,
    roadSplits: roadsFile.splits ?? [],
    roadDividers: roadsFile.dividers ?? [],
    raisedRoads: roadsFile.raised ?? [],
    buildings: (await readChecked(DATA_FILES.realityBuildings, realityBuildingsSchema, { buildings: [] })).buildings,
    zones: (await readChecked(DATA_FILES.realityZones, realityZonesSchema, { zones: [] })).zones,
    measuredRoadWidths: (await readChecked(DATA_FILES.measuredRoadWidths, measuredRoadWidthsSchema, { measuredAt: '', roads: [] })).roads,
  };
}
