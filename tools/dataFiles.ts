// Where the map tools read and write their files, and loaders for the files that
// aren't part of data/config/ (which src/config/worldConfig.ts loads).

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type * as z from 'zod';
import { parseDataFile } from '../src/config/worldConfig';
import { measuredRoadPositionsSchema, measuredRoadWidthsSchema, observedRoadWidthsSchema, paintedRoadsSchema, realityBlocksSchema, realityPlacesSchema, realityBuildingsSchema, realityRoadsSchema, realityRoadsideSchema, realityZonesSchema } from '../src/schema/realitySchemas';

export const DATA_FILES = {
  osm: 'data/sources/osm/area.json',
  satelliteBuildings: 'data/sources/overture/buildings.json',
  outerAreaFolder: 'data/sources/overture/outer',
  /** What the builder of the outer map keeps between its steps; made anew each time. */
  outerWorkingFolder: 'data/sources/overture/outer/working',
  outerRoads: 'data/sources/osm/outer-roads.json',
  roadPoints: 'data/sources/osm/road-points.json',
  outerPlaces: 'data/sources/osm/outer-places.json',
  landCover: 'data/sources/landcover/worldcover.json',
  outerLandCover: 'data/sources/landcover/outer-worldcover.json',
  terrain: 'data/sources/terrain/terrain.json',
  realityRoads: 'data/reality/roads.json',
  realityBuildings: 'data/reality/buildings.json',
  realityZones: 'data/reality/zones.json',
  realityRoadside: 'data/reality/roadside.json',
  measuredRoadWidths: 'data/reality/measured-road-widths.json',
  measuredRoadPositions: 'data/reality/measured-road-positions.json',
  observedRoadWidths: 'data/reality/observed-road-widths.json',
  paintedRoads: 'data/reality/painted-roads.json',
  areaSurvey: 'data/reality/area-survey.json',
  realityBlocks: 'data/reality/blocks.json',
  realityPlaces: 'data/reality/places.json',
  mapOutputFolder: 'public/chunks',
  outerOutputFolder: 'public/outer',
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
  const buildingsFile = await readChecked(DATA_FILES.realityBuildings, realityBuildingsSchema, { buildings: [] });
  const roadsFile = await readChecked(DATA_FILES.realityRoads, realityRoadsSchema, { roads: [] });
  return {
    roads: roadsFile.roads,
    addedRoads: roadsFile.added ?? [],
    roadSplits: roadsFile.splits ?? [],
    roadBends: roadsFile.bends ?? [],
    roadDividers: roadsFile.dividers ?? [],
    raisedRoads: roadsFile.raised ?? [],
    flyovers: roadsFile.flyovers ?? [],
    viaducts: roadsFile.viaducts ?? [],
    footbridges: roadsFile.footbridges ?? [],
    roadsLeftOut: roadsFile.leftOut ?? [],
    pointsLeftOut: new Set((roadsFile.pointsLeftOut ?? []).flatMap(({ osmNodeIds }) => osmNodeIds)),
    buildings: buildingsFile.buildings,
    tracedRoofs: buildingsFile.traced ?? [],
    blocks: (await readChecked(DATA_FILES.realityBlocks, realityBlocksSchema, { blocks: [] })).blocks,
    places: parseDataFile(DATA_FILES.realityPlaces, realityPlacesSchema, await readJson(DATA_FILES.realityPlaces)),
    zones: (await readChecked(DATA_FILES.realityZones, realityZonesSchema, { zones: [] })).zones,
    roadside: await readChecked(DATA_FILES.realityRoadside, realityRoadsideSchema, { fences: [], treeRows: [], things: [] }),
    measuredRoadWidths: (await readChecked(DATA_FILES.measuredRoadWidths, measuredRoadWidthsSchema, { measuredAt: '', roads: [] })).roads,
    measuredRoadPositions: (await readChecked(DATA_FILES.measuredRoadPositions, measuredRoadPositionsSchema, { measuredAt: '', points: [] })).points,
    observedRoadWidthSpots: (await readChecked(DATA_FILES.observedRoadWidths, observedRoadWidthsSchema, { spots: [] })).spots,
    paintedRoadStrokes: (await readChecked(DATA_FILES.paintedRoads, paintedRoadsSchema, { strokes: [] })).strokes,
  };
}

/**
 * The OSM roads a person has set by hand in data/reality/roads.json: given a width, moved, cut, raised, or paired
 * across a divider. (A road that is only given a kind or a shop chance still takes its width and place from
 * the paint or the survey.) The survey leaves these alone: it neither moves them nor cuts them into stretches.
 */
export function roadsSetByHand(reality: Awaited<ReturnType<typeof readReality>>): Set<number> {
  return new Set([
    ...reality.roads.filter((correction) => correction.widthMetres !== undefined || correction.shiftLeftMetres !== undefined).flatMap((correction) => correction.osmWayIds),
    ...reality.roadSplits.flatMap((split) => [split.osmWayId, split.partAfterGetsWayId]),
    ...reality.roadDividers.flatMap((divider) => divider.betweenOsmWayIds),
    ...reality.raisedRoads.map((raised) => raised.osmWayId),
  ]);
}
