// Where the map tools read and write their files, and loaders for the files that
// aren't part of data/config/ (which src/config/worldConfig.ts loads).

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type * as z from 'zod';
import { parseDataFile } from '../src/config/worldConfig';
import { measuredRoadPositionsSchema, measuredRoadWidthsSchema, observedRoadWidthsSchema, paintedRoadsSchema, realityBuildingsSchema, realityRoadsSchema, realityRoadsideSchema, realityZonesSchema } from '../src/schema/realitySchemas';

export const DATA_FILES = {
  osm: 'data/sources/osm/area.json',
  satelliteBuildings: 'data/sources/overture/buildings.json',
  landCover: 'data/sources/landcover/worldcover.json',
  realityRoads: 'data/reality/roads.json',
  realityBuildings: 'data/reality/buildings.json',
  realityZones: 'data/reality/zones.json',
  realityRoadside: 'data/reality/roadside.json',
  measuredRoadWidths: 'data/reality/measured-road-widths.json',
  measuredRoadPositions: 'data/reality/measured-road-positions.json',
  observedRoadWidths: 'data/reality/observed-road-widths.json',
  paintedRoads: 'data/reality/painted-roads.json',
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
    roadside: await readChecked(DATA_FILES.realityRoadside, realityRoadsideSchema, { fences: [], treeRows: [], things: [] }),
    measuredRoadWidths: (await readChecked(DATA_FILES.measuredRoadWidths, measuredRoadWidthsSchema, { measuredAt: '', roads: [] })).roads,
    measuredRoadPositions: (await readChecked(DATA_FILES.measuredRoadPositions, measuredRoadPositionsSchema, { measuredAt: '', points: [] })).points,
    observedRoadWidthSpots: (await readChecked(DATA_FILES.observedRoadWidths, observedRoadWidthsSchema, { spots: [] })).spots,
    paintedRoadStrokes: (await readChecked(DATA_FILES.paintedRoads, paintedRoadsSchema, { strokes: [] })).strokes,
  };
}

/**
 * The OSM roads a person has set by hand in data/reality/roads.json: given a width, cut, raised, or paired
 * across a divider. The survey leaves these alone: it neither moves them nor cuts them into stretches.
 */
export function roadsSetByHand(reality: Awaited<ReturnType<typeof readReality>>): Set<number> {
  return new Set([
    ...reality.roads.flatMap((correction) => correction.osmWayIds),
    ...reality.roadSplits.flatMap((split) => [split.osmWayId, split.partAfterGetsWayId]),
    ...reality.roadDividers.flatMap((divider) => divider.betweenOsmWayIds),
    ...reality.raisedRoads.map((raised) => raised.osmWayId),
  ]);
}

/**
 * The id the map builder gives a later stretch of an OSM road it has cut where the width changes.
 * The first stretch keeps the OSM id. Negative, so it can never be mistaken for a real OSM way.
 */
export function stretchWayId(osmWayId: number, stretchNumber: number): number {
  return stretchNumber === 0 ? osmWayId : -(osmWayId * 100 + stretchNumber);
}
