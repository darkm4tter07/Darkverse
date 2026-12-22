// Turns the downloaded data plus our own data files into the game's map files.
//
//   npm run map:build
//
// Steps: read OSM → convert to world metres → mark everything that's already taken
// (roads, water, parks, real buildings, keep-empty zones) on a grid → fill free plots
// along the galis with generated houses where land cover says "built-up" → add trees
// where it says "trees" → apply building corrections → cut into chunks → write files.
//
// Every number and colour comes from data/config/ and data/reality/; this file only
// holds the steps. Inputs are listed in tools/dataFiles.ts.
//
// Map data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation (ODbL),
// © ESA WorldCover project 2021 / Copernicus Sentinel data (CC BY 4.0).

import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { buildingStyles, generationRules, mapArea, streetStyles, vehicleModelsOfKind } from '../src/config/worldConfig';
import type { AreaKind, RoadKind } from '../src/schema/common';
import type { Area, Building, ChunkData, MapManifest, Nala, ParkedVehicle, RaisedRoad, RoadPiece, WalkingNetwork, WaterLine } from '../src/schema/mapOutputSchemas';
import { NalaShape } from '../src/world/nalaShape';
import { easeInOut, RaisedGround } from '../src/world/raisedGround';
import { chunkKeyAt, toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { SeededRandom } from '../src/world/seededRandom';
import { DATA_FILES, readJson, readReality, roadsSetByHand, stretchWayId } from './dataFiles';
import { paintAlongRoad, paintMiddleAt, PaintSheet } from './paintedRoads';
import { acrossOf, moveThatSuitsAll, type MoveAsked } from './roadMoves';
import { centreOf, distanceToSegment, flatten, isInsidePolygon, nearestPointOnSegment, overlapArea, pointsFromFlat, polygonArea, roundToDecimetre } from '../src/world/geometry';

const rules = generationRules;
const reality = await readReality();

// ---------------------------------------------------------------------------
// Reading OSM
// ---------------------------------------------------------------------------

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}
interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}
interface OsmFile {
  elements: Array<OsmNode | OsmWay | { type: 'relation' }>;
}

const osm = (await readJson(DATA_FILES.osm)) as OsmFile;

const nodePositions = new Map<number, WorldPoint>();
const ways: OsmWay[] = [];
for (const element of osm.elements) {
  if (element.type === 'node') nodePositions.set(element.id, toWorld(element.lat, element.lon));
  if (element.type === 'way') ways.push(element);
}

// Moves from npm run map:survey: OSM's line for a gali, shifted onto the middle of the gap between its houses.
// Done before anything else looks at a road, so every later step sees the road where it really runs.
for (const moved of reality.measuredRoadPositions) {
  const position = nodePositions.get(moved.osmNodeId);
  if (position) nodePositions.set(moved.osmNodeId, { x: position.x + moved.eastMetres, z: position.z + moved.southMetres });
}

const setByHand = roadsSetByHand(reality);
const isRoad = (way: OsmWay) => Boolean(way.tags?.highway && rules.roadTypes[way.tags.highway] && way.tags.area !== 'yes');
const nodesOnMap = (way: OsmWay) => way.nodes.filter((nodeId) => nodePositions.has(nodeId));

// Paint from the 2D layout view (data/reality/painted-roads.json): where a person painted a road's surface over the
// satellite picture, the road's points move onto the middle of that paint. Done after the survey's moves, so
// what a person painted has the last word. Roads set in roads.json stay where their owner put them.
const paintSheet = new PaintSheet(reality.paintedRoadStrokes);
let pointsMovedOntoPaint = 0;
if (paintSheet.hasPaint) {
  const nodesHeldInPlace = new Set(ways.filter((way) => setByHand.has(way.id)).flatMap((way) => way.nodes));
  const movesAskedByNodeId = new Map<number, MoveAsked[]>();
  for (const way of ways) {
    if (!isRoad(way) || setByHand.has(way.id)) continue;
    const nodes = nodesOnMap(way);
    const roadLine = nodes.map((nodeId) => nodePositions.get(nodeId)!);
    const readings = paintAlongRoad(paintSheet, roadLine);
    let alongMetres = 0;
    nodes.forEach((nodeId, index) => {
      if (index > 0) alongMetres += Math.hypot(roadLine[index].x - roadLine[index - 1].x, roadLine[index].z - roadLine[index - 1].z);
      const middleLiesAcrossMetres = paintMiddleAt(readings, alongMetres);
      if (middleLiesAcrossMetres === null || nodesHeldInPlace.has(nodeId)) return;
      // The road's heading at this point: from the point before it to the point after it.
      const before = roadLine[Math.max(0, index - 1)];
      const after = roadLine[Math.min(roadLine.length - 1, index + 1)];
      const length = Math.hypot(after.x - before.x, after.z - before.z);
      if (length === 0) return;
      const across = acrossOf({ x: (after.x - before.x) / length, z: (after.z - before.z) / length });
      movesAskedByNodeId.set(nodeId, [...(movesAskedByNodeId.get(nodeId) ?? []), { across, metres: middleLiesAcrossMetres }]);
    });
  }
  for (const [nodeId, movesAsked] of movesAskedByNodeId) {
    let { eastMetres, southMetres } = moveThatSuitsAll(movesAsked);
    const moveMetres = Math.hypot(eastMetres, southMetres);
    if (moveMetres > rules.paintedRoads.furthestMoveMetres) {
      eastMetres *= rules.paintedRoads.furthestMoveMetres / moveMetres;
      southMetres *= rules.paintedRoads.furthestMoveMetres / moveMetres;
    }
    const position = nodePositions.get(nodeId)!;
    nodePositions.set(nodeId, { x: position.x + eastMetres, z: position.z + southMetres });
    pointsMovedOntoPaint++;
  }
}

// Cuts from data/reality/roads.json → splits: an OSM way that is really two different roads becomes two ways here.
for (const split of reality.roadSplits) {
  const way = ways.find((candidate) => candidate.id === split.osmWayId);
  if (!way) throw new Error(`roads.json → splits "${split.name}": OSM way ${split.osmWayId} is not in the OSM download`);
  if (ways.some((candidate) => candidate.id === split.partAfterGetsWayId)) throw new Error(`roads.json → splits "${split.name}": ${split.partAfterGetsWayId} is already the id of another way`);
  const cutSpot = toWorld(split.at.lat, split.at.lon);
  const distanceToCut = (nodeId: number) => {
    const position = nodePositions.get(nodeId);
    return position ? Math.hypot(position.x - cutSpot.x, position.z - cutSpot.z) : Infinity;
  };
  let cutIndex = 0;
  way.nodes.forEach((nodeId, index) => {
    if (distanceToCut(nodeId) < distanceToCut(way.nodes[cutIndex])) cutIndex = index;
  });
  if (cutIndex === 0 || cutIndex === way.nodes.length - 1) throw new Error(`roads.json → splits "${split.name}": the cut falls on an end of the way, so there is nothing to cut off`);
  // Both parts keep the point they are cut at, so the two roads still join there.
  ways.push({ ...way, id: split.partAfterGetsWayId, nodes: way.nodes.slice(cutIndex) });
  way.nodes = way.nodes.slice(0, cutIndex + 1);
}

// Cuts from npm run map:survey: a gali whose width changes along its length becomes one way per stretch,
// each with its own measured width. Roads set by hand keep the one width their owner gave them.

// Widths a person marked on the satellite picture (data/reality/observed-road-widths.json). Each spot belongs to
// the road passing nearest to it and tells that road's width there.
interface SpotOnRoad {
  alongMetres: number;
  widthMetres: number;
}
const spotsByWayId = new Map<number, SpotOnRoad[]>();
let spotsFarFromEveryRoad = 0;
let spotsOnRoadsSetByHand = 0;
for (const spot of reality.observedRoadWidthSpots) {
  const spotAt = toWorld(spot.lat, spot.lon);
  let nearest: { wayId: number; alongMetres: number; distanceMetres: number } | null = null;
  for (const way of ways) {
    if (!isRoad(way)) continue;
    const nodes = nodesOnMap(way);
    let travelled = 0;
    for (let index = 0; index < nodes.length - 1; index++) {
      const start = nodePositions.get(nodes[index])!;
      const end = nodePositions.get(nodes[index + 1])!;
      const length = Math.hypot(end.x - start.x, end.z - start.z);
      if (length === 0) continue;
      // How far along this piece the spot sits, held to the piece's two ends.
      const shareAlong = Math.min(1, Math.max(0, ((spotAt.x - start.x) * (end.x - start.x) + (spotAt.z - start.z) * (end.z - start.z)) / (length * length)));
      const distanceMetres = Math.hypot(start.x + (end.x - start.x) * shareAlong - spotAt.x, start.z + (end.z - start.z) * shareAlong - spotAt.z);
      if (!nearest || distanceMetres < nearest.distanceMetres) nearest = { wayId: way.id, alongMetres: travelled + shareAlong * length, distanceMetres };
      travelled += length;
    }
  }
  if (!nearest || nearest.distanceMetres > rules.observedRoadWidths.spotBelongsWithinMetres) spotsFarFromEveryRoad++;
  else if (setByHand.has(nearest.wayId)) spotsOnRoadsSetByHand++;
  else spotsByWayId.set(nearest.wayId, [...(spotsByWayId.get(nearest.wayId) ?? []), { alongMetres: nearest.alongMetres, widthMetres: spot.widthMetres }]);
}

// Paint says the same kind of thing as a marked spot, many times over: the road's width at places along it.
// Read again here, along the roads as they now lie on the paint.
let roadsFollowingPaint = 0;
if (paintSheet.hasPaint) {
  for (const way of ways) {
    if (!isRoad(way) || setByHand.has(way.id)) continue;
    const readings = paintAlongRoad(paintSheet, nodesOnMap(way).map((nodeId) => nodePositions.get(nodeId)!));
    if (readings.length === 0) continue;
    roadsFollowingPaint++;
    spotsByWayId.set(way.id, [...(spotsByWayId.get(way.id) ?? []), ...readings.map(({ alongMetres, widthMetres }) => ({ alongMetres, widthMetres }))]);
  }
}

/** A road's width from the spots marked on it, in the same shape the survey writes: one width, or stretches where it changes. */
function widthFromSpots(osmWayId: number, spots: SpotOnRoad[]): (typeof reality.measuredRoadWidths)[number] {
  const averageWidth = (group: SpotOnRoad[]) => group.reduce((sum, spot) => sum + spot.widthMetres, 0) / group.length;
  // Going along the road, neighbouring spots of about the same width are one stretch.
  const groups: SpotOnRoad[][] = [];
  for (const spot of [...spots].sort((first, second) => first.alongMetres - second.alongMetres)) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && Math.abs(spot.widthMetres - averageWidth(lastGroup)) < rules.roadWidthMeasurement.stretches.newStretchFromDifferenceMetres) lastGroup.push(spot);
    else groups.push([spot]);
  }
  const stretches = groups.map((group, index) => {
    const groupBefore = groups[index - 1];
    // A new stretch begins midway between the last spot of one width and the first spot of the next.
    const fromMetres = groupBefore ? roundToDecimetre((groupBefore[groupBefore.length - 1].alongMetres + group[0].alongMetres) / 2) : 0;
    return { fromMetres, widthMetres: roundToDecimetre(averageWidth(group)) };
  });
  return { osmWayId, widthMetres: stretches[0].widthMetres, samples: spots.length, ...(stretches.length >= 2 ? { stretches } : {}) };
}

// A road with marked spots uses those; any other road uses what the survey measured for it, if anything.
const observedWayIds = new Set<number>(spotsByWayId.keys());
const widthRecords = [
  ...[...spotsByWayId].map(([wayId, spots]) => widthFromSpots(wayId, spots)),
  ...reality.measuredRoadWidths.filter((measured) => !spotsByWayId.has(measured.osmWayId)),
];
const stretchWidthByWayId = new Map<number, number>();
// A cut needs a point of its own on the road; these are not OSM's, so they count down from -1.
let nextCutNodeId = -1;
for (const measured of widthRecords) {
  const way = ways.find((candidate) => candidate.id === measured.osmWayId);
  if (!measured.stretches || !way || setByHand.has(way.id)) continue;
  let nodesLeft = way.nodes.filter((nodeId) => nodePositions.has(nodeId));
  let metresBeforeNodesLeft = 0;
  const parts: number[][] = [];
  for (const stretch of measured.stretches.slice(1)) {
    // Walk along what is left of the road to the spot where this stretch begins, and cut there.
    let travelled = metresBeforeNodesLeft;
    for (let index = 0; index < nodesLeft.length - 1; index++) {
      const start = nodePositions.get(nodesLeft[index])!;
      const end = nodePositions.get(nodesLeft[index + 1])!;
      const length = Math.hypot(end.x - start.x, end.z - start.z);
      if (travelled + length <= stretch.fromMetres || length === 0) {
        travelled += length;
        continue;
      }
      const share = (stretch.fromMetres - travelled) / length;
      const cutNodeId = nextCutNodeId--;
      nodePositions.set(cutNodeId, { x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share });
      // Both parts keep the point they are cut at, so the two stretches still join there.
      parts.push([...nodesLeft.slice(0, index + 1), cutNodeId]);
      nodesLeft = [cutNodeId, ...nodesLeft.slice(index + 1)];
      metresBeforeNodesLeft = stretch.fromMetres;
      break;
    }
  }
  parts.push(nodesLeft);
  // The survey measured along OSM's own line; if moving the points shortened the road past a cut, the cut is skipped.
  parts.forEach((nodes, partNumber) => {
    const stretchId = stretchWayId(way.id, partNumber);
    stretchWidthByWayId.set(stretchId, measured.stretches![Math.min(partNumber, measured.stretches!.length - 1)].widthMetres);
    if (observedWayIds.has(way.id)) observedWayIds.add(stretchId);
    if (partNumber === 0) way.nodes = nodes;
    else ways.push({ ...way, id: stretchId, nodes });
  });
}

// Sideways shifts from data/reality/roads.json: a road whose surface lies to one side of the line OSM drew for it.
// The points themselves are moved, so the roads that join it still meet it.
const shiftedPositions = new Map<number, WorldPoint>();
for (const correction of reality.roads) {
  if (!correction.shiftLeftMetres) continue;
  for (const wayId of correction.osmWayIds) {
    const nodeIds = ways.find((candidate) => candidate.id === wayId)?.nodes.filter((nodeId) => nodePositions.has(nodeId)) ?? [];
    nodeIds.forEach((nodeId, index) => {
      // Sideways of the road at this point: square to the line from the point before it to the point after it.
      const before = nodePositions.get(nodeIds[Math.max(0, index - 1)])!;
      const after = nodePositions.get(nodeIds[Math.min(nodeIds.length - 1, index + 1)])!;
      const length = Math.hypot(after.x - before.x, after.z - before.z);
      if (length === 0 || shiftedPositions.has(nodeId)) return;
      const position = nodePositions.get(nodeId)!;
      // Left of someone travelling along the road: facing east (+x), that is north (-z).
      shiftedPositions.set(nodeId, {
        x: position.x + ((after.z - before.z) / length) * correction.shiftLeftMetres!,
        z: position.z - ((after.x - before.x) / length) * correction.shiftLeftMetres!,
      });
    });
  }
}
// Moved only now, so that every point was shifted square to the road as OSM drew it.
for (const [nodeId, position] of shiftedPositions) nodePositions.set(nodeId, position);

function wayPoints(way: OsmWay): WorldPoint[] {
  return way.nodes.map((nodeId) => nodePositions.get(nodeId)).filter((point): point is WorldPoint => point !== undefined);
}

function isClosed(way: OsmWay): boolean {
  return way.nodes.length > 3 && way.nodes[0] === way.nodes[way.nodes.length - 1];
}

/** A closed way repeats its first point at the end; outlines here don't. */
function outlinePoints(way: OsmWay): WorldPoint[] {
  return wayPoints(way).slice(0, -1);
}

function areaKindOf(tags: Record<string, string>): AreaKind | null {
  return rules.areaTags.find((areaTag) => tags[areaTag.tag] === areaTag.value)?.kind ?? null;
}

const roadWays: OsmWay[] = [];
const osmBuildingWays: OsmWay[] = [];
const areas: Array<{ kind: AreaKind; name?: string; points: WorldPoint[] }> = [];
const waterLines: Array<{ osmWayId: number; name?: string; widthMetres: number; linePoints: WorldPoint[]; isNala?: boolean }> = [];

for (const way of ways) {
  const tags = way.tags ?? {};
  if (tags.highway && rules.roadTypes[tags.highway] && tags.area !== 'yes') {
    roadWays.push(way);
  } else if (tags.building && isClosed(way)) {
    osmBuildingWays.push(way);
  } else if (isClosed(way) && areaKindOf(tags)) {
    areas.push({ kind: areaKindOf(tags)!, name: tags.name, points: outlinePoints(way) });
  } else if (tags.waterway && rules.waterwayWidthsMetres[tags.waterway]) {
    const widthMetres = Number(tags.width) || rules.waterwayWidthsMetres[tags.waterway];
    waterLines.push({ osmWayId: way.id, name: tags.name, widthMetres, linePoints: wayPoints(way) });
  }
}

// ---------------------------------------------------------------------------
// Reading the satellite-based data (both optional: without them the map still builds)
// ---------------------------------------------------------------------------

interface SatelliteBuilding {
  id: string;
  outline: [number, number][];
  drawnBy: string;
}
const satelliteBuildings: SatelliteBuilding[] | null = existsSync(DATA_FILES.satelliteBuildings)
  ? ((await readJson(DATA_FILES.satelliteBuildings)) as { buildings: SatelliteBuilding[] }).buildings
  : null;

interface LandCover {
  west: number;
  north: number;
  degreesPerColumn: number;
  degreesPerRow: number;
  columns: number;
  rows: number;
  classes: number[];
}
const landCover: LandCover | null = existsSync(DATA_FILES.landCover) ? ((await readJson(DATA_FILES.landCover)) as LandCover) : null;

/** The land cover class at a world point, or null when there's no land cover data. */
function landCoverAt(x: number, z: number): number | null {
  if (!landCover) return null;
  const { lat, lon } = toLatLon(x, z);
  const column = Math.floor((lon - landCover.west) / landCover.degreesPerColumn);
  const row = Math.floor((landCover.north - lat) / landCover.degreesPerRow);
  if (column < 0 || row < 0 || column >= landCover.columns || row >= landCover.rows) return null;
  return landCover.classes[row * landCover.columns + column];
}

/** Houses are only generated on land the satellite sees as built-up. Without land cover data, anywhere goes. */
function looksBuiltUp(x: number, z: number): boolean {
  const landClass = landCoverAt(x, z);
  return landClass === null || landClass === rules.landCover.builtUpClass;
}

// ---------------------------------------------------------------------------
// Roads: width, kind and shop chance, from reality corrections > measurements > rules
// ---------------------------------------------------------------------------

const roadCorrectionByWayId = new Map(reality.roads.flatMap((correction) => correction.osmWayIds.map((wayId) => [wayId, correction] as const)));
// A road cut into stretches has a width for each stretch; that wins over the one width measured for the whole road.
const measuredWidthByWayId = new Map([...widthRecords.map((measured) => [measured.osmWayId, measured.widthMetres] as const), ...stretchWidthByWayId]);

/** OSM's width tag in metres. Mappers write "6", "6 m", "6.5m" or, in India, often feet: "20'" or "20 ft". */
function osmWidthMetres(way: OsmWay): number | undefined {
  const tag = way.tags?.width?.trim();
  if (!tag) return undefined;
  const number = Number.parseFloat(tag);
  if (!Number.isFinite(number) || number <= 0) return undefined;
  const isFeet = /'|ft|feet/i.test(tag);
  const METRES_PER_FOOT = 0.3048;
  return isFeet ? Math.round(number * METRES_PER_FOOT * 10) / 10 : number;
}

/** Width priority: our hand correction > an OSM mapper's width tag > satellite measurement > guess from road type. */
function roadTypeOf(way: OsmWay): { kind: RoadKind; widthMetres: number; widthSource: RoadPiece['widthSource'] } {
  const ruleForType = rules.roadTypes[way.tags!.highway];
  const correction = roadCorrectionByWayId.get(way.id);
  const osmWidth = osmWidthMetres(way);
  const measuredWidth = measuredWidthByWayId.get(way.id);
  const kind = correction?.kind ?? ruleForType.kind;
  if (correction?.widthMetres !== undefined) return { kind, widthMetres: correction.widthMetres, widthSource: 'reality' };
  if (osmWidth !== undefined) return { kind, widthMetres: osmWidth, widthSource: 'osm' };
  if (measuredWidth !== undefined) return { kind, widthMetres: measuredWidth, widthSource: observedWayIds.has(way.id) ? 'observed' : 'measured' };
  return { kind, widthMetres: ruleForType.widthMetres, widthSource: 'rule' };
}

/** How likely a house facing this road has a shop on its ground floor. */
function shopChanceAlong(way: OsmWay): number {
  return roadCorrectionByWayId.get(way.id)?.shopChance ?? rules.shopChanceByRoadKind[roadTypeOf(way).kind];
}

/** The roads an outline touches (a corner within reach of the road's edge). */
function roadsTouching(outline: WorldPoint[]): OsmWay[] {
  return roadWays.filter((way) => {
    const reach = roadTypeOf(way).widthMetres / 2 + 2.5;
    const points = wayPoints(way);
    return outline.some((corner) =>
      points.some((point, index) => index < points.length - 1 && distanceToSegment(corner.x, corner.z, point, points[index + 1]) <= reach),
    );
  });
}

/** Road segments with their half widths, bucketed by area, so "which road is near here?" only checks nearby ones. */
interface RoadSegment {
  wayId: number;
  start: WorldPoint;
  end: WorldPoint;
  halfWidth: number;
}
const ROAD_BUCKET_METRES = 25;
const roadSegmentsByBucket = new Map<string, RoadSegment[]>();
for (const way of roadWays) {
  const halfWidth = roadTypeOf(way).widthMetres / 2;
  // Each segment is filed under every bucket within reach of it, so one lookup finds it.
  const reach = halfWidth + rules.buildings.frontWallReachMetres;
  const points = wayPoints(way);
  for (let index = 0; index < points.length - 1; index++) {
    const segment = { wayId: way.id, start: points[index], end: points[index + 1], halfWidth };
    const firstColumn = Math.floor((Math.min(segment.start.x, segment.end.x) - reach) / ROAD_BUCKET_METRES);
    const lastColumn = Math.floor((Math.max(segment.start.x, segment.end.x) + reach) / ROAD_BUCKET_METRES);
    const firstRow = Math.floor((Math.min(segment.start.z, segment.end.z) - reach) / ROAD_BUCKET_METRES);
    const lastRow = Math.floor((Math.max(segment.start.z, segment.end.z) + reach) / ROAD_BUCKET_METRES);
    for (let column = firstColumn; column <= lastColumn; column++) {
      for (let row = firstRow; row <= lastRow; row++) {
        const key = `${column},${row}`;
        if (!roadSegmentsByBucket.has(key)) roadSegmentsByBucket.set(key, []);
        roadSegmentsByBucket.get(key)!.push(segment);
      }
    }
  }
}
function roadSegmentsNear(point: WorldPoint): RoadSegment[] {
  return roadSegmentsByBucket.get(`${Math.floor(point.x / ROAD_BUCKET_METRES)},${Math.floor(point.z / ROAD_BUCKET_METRES)}`) ?? [];
}

/** For real outlines we don't know which road they face, so use the most shop-like road they touch. */
function shopChanceForOutline(outline: WorldPoint[]): number {
  return Math.max(0, ...roadsTouching(outline).map(shopChanceAlong));
}

// ---------------------------------------------------------------------------
// The "what's already taken" grid
// ---------------------------------------------------------------------------

const southWest = toWorld(mapArea.box.south, mapArea.box.west);
const northEast = toWorld(mapArea.box.north, mapArea.box.east);
const bounds = { minX: southWest.x, maxX: northEast.x, minZ: northEast.z, maxZ: southWest.z };

/**
 * What fills each cell. Hard things (roads, water, real buildings) stop a plot from
 * growing; generated houses are checked exactly instead (see fitPlotDepth), because a
 * grid this coarse can't tell two houses that only share a wall from two that overlap.
 */
const enum CellContents {
  Free = 0,
  Hard = 1,
  GeneratedHouse = 2,
}

class TakenGrid {
  readonly cellMetres = rules.takenGridCellMetres;
  private readonly columns = Math.ceil((bounds.maxX - bounds.minX) / this.cellMetres);
  private readonly rows = Math.ceil((bounds.maxZ - bounds.minZ) / this.cellMetres);
  private readonly cells = new Uint8Array(this.columns * this.rows);

  private cellIndex(x: number, z: number): number {
    const column = Math.floor((x - bounds.minX) / this.cellMetres);
    const row = Math.floor((z - bounds.minZ) / this.cellMetres);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return -1;
    return row * this.columns + column;
  }

  /** Nothing at all here. Outside the map box counts as taken, so nothing gets built past the edge. */
  isFree(x: number, z: number): boolean {
    const index = this.cellIndex(x, z);
    return index !== -1 && this.cells[index] === CellContents.Free;
  }

  /** No road, water or real building here (a generated house may be). */
  hasNothingHard(x: number, z: number): boolean {
    const index = this.cellIndex(x, z);
    return index !== -1 && this.cells[index] !== CellContents.Hard;
  }

  private take(x: number, z: number, contents: CellContents): void {
    const index = this.cellIndex(x, z);
    // A generated house never overwrites something hard.
    if (index !== -1 && this.cells[index] !== CellContents.Hard) this.cells[index] = contents;
  }

  /** Calls `visit` with the centre of every cell inside the given box. */
  private forEachCellCentre(minX: number, maxX: number, minZ: number, maxZ: number, visit: (x: number, z: number) => void): void {
    const cell = this.cellMetres;
    const firstX = bounds.minX + (Math.floor((minX - bounds.minX) / cell) + 0.5) * cell;
    const firstZ = bounds.minZ + (Math.floor((minZ - bounds.minZ) / cell) + 0.5) * cell;
    for (let z = firstZ; z <= maxZ; z += cell) {
      for (let x = firstX; x <= maxX; x += cell) visit(x, z);
    }
  }

  takePolygon(polygon: WorldPoint[], contents: CellContents = CellContents.Hard): void {
    const xs = polygon.map((point) => point.x);
    const zs = polygon.map((point) => point.z);
    this.forEachCellCentre(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), (x, z) => {
      if (isInsidePolygon(x, z, polygon)) this.take(x, z, contents);
    });
  }

  takeAlongLine(line: WorldPoint[], halfWidthMetres: number): void {
    for (let index = 0; index < line.length - 1; index++) {
      const start = line[index];
      const end = line[index + 1];
      this.forEachCellCentre(
        Math.min(start.x, end.x) - halfWidthMetres,
        Math.max(start.x, end.x) + halfWidthMetres,
        Math.min(start.z, end.z) - halfWidthMetres,
        Math.max(start.z, end.z) + halfWidthMetres,
        (x, z) => {
          if (distanceToSegment(x, z, start, end) <= halfWidthMetres) this.take(x, z, CellContents.Hard);
        },
      );
    }
  }
}

const taken = new TakenGrid();

for (const way of roadWays) {
  taken.takeAlongLine(wayPoints(way), roadTypeOf(way).widthMetres / 2 + rules.gapBetweenRoadAndHouseMetres);
}
for (const area of areas) {
  taken.takePolygon(area.points);
  if (area.kind === 'water') taken.takeAlongLine([...area.points, area.points[0]], rules.canalBankClearanceMetres);
}
for (const waterLine of waterLines) {
  taken.takeAlongLine(waterLine.linePoints, waterLine.widthMetres / 2 + rules.canalBankClearanceMetres);
}
// Fences and single things from data/reality/roadside.json take their ground before anything is generated,
// so no house, tree or parked vehicle ends up standing in a fence.
const roadsideRules = rules.roadside;
const fenceLines = reality.roadside.fences.map((fence) => ({ ...fence, points: fence.line.map(({ lat, lon }) => toWorld(lat, lon)) }));
const roadsideThingSpots = reality.roadside.things.map((thing) => {
  const look = streetStyles.roadsideThings.kinds[thing.kind];
  if (!look) throw new Error(`roadside.json → things "${thing.name}": kind "${thing.kind}" has no look in street-styles.json → roadsideThings → kinds`);
  return { ...thing, look, spot: toWorld(thing.at.lat, thing.at.lon) };
});
for (const fence of fenceLines) taken.takeAlongLine(fence.points, roadsideRules.keepClearOfFencesMetres);
for (const thing of roadsideThingSpots) taken.takeAlongLine([thing.spot, thing.spot], Math.max(thing.look.solidAlongMetres, thing.look.solidAcrossMetres) / 2);

// Real building outlines. The satellite file already contains the OSM buildings,
// so it replaces them rather than adding to them.
interface RealBuilding {
  id: string;
  source: 'osm' | 'satellite';
  outline: WorldPoint[];
}
const isInsideMapBox = (point: WorldPoint) => point.x >= bounds.minX && point.x <= bounds.maxX && point.z >= bounds.minZ && point.z <= bounds.maxZ;

// Roads marked clearBuildingsStandingOnRoad in data/reality/roads.json.
const clearedRoadSurfaces = roadWays.filter((way) => roadCorrectionByWayId.get(way.id)?.clearBuildingsStandingOnRoad).map(roadSurfaceRectangles);

const realBuildingsInBox: RealBuilding[] = (
  satelliteBuildings
    ? satelliteBuildings.map((building): RealBuilding => ({
        id: `overture-${building.id}`,
        source: building.drawnBy === 'OpenStreetMap' ? 'osm' : 'satellite',
        // Rings repeat their first point at the end; outlines here don't. Rounded once, here,
        // the way the map files store them, so every later check uses exactly the saved corners.
        outline: building.outline.slice(0, -1).map(([lon, lat]) => {
          const corner = toWorld(lat, lon);
          return { x: roundToDecimetre(corner.x), z: roundToDecimetre(corner.z) };
        }),
      }))
    : osmBuildingWays.map((way): RealBuilding => ({ id: `osm-${way.id}`, source: 'osm', outline: outlinePoints(way) }))
)
  // The downloads include every building that touches the box; keep those standing in it.
  .filter((building) => isInsideMapBox(centreOf(building.outline)));
// Zones from data/reality/zones.json. Real buildings inside them stay, unless the zone drops the small ones.
const zoneOutlines = reality.zones.map((zone) => ({ ...zone, points: zone.outline.map(({ lat, lon }) => toWorld(lat, lon)) }));
const isInZoneWith = (rule: 'noGeneratedHouses' | 'noTrees', point: WorldPoint) =>
  zoneOutlines.some((zone) => zone[rule] && isInsidePolygon(point.x, point.z, zone.points));

/** True for a real building standing in a zone that leaves out real buildings as small as it is. */
function isDroppedByItsZone(building: RealBuilding): boolean {
  const centre = centreOf(building.outline);
  const footprintArea = polygonArea(building.outline);
  return zoneOutlines.some(
    (zone) => zone.dropRealBuildingsSmallerThanSquareMetres !== undefined && footprintArea < zone.dropRealBuildingsSmallerThanSquareMetres && isInsidePolygon(centre.x, centre.z, zone.points),
  );
}

const realBuildingsOffClearedRoads = realBuildingsInBox.filter((building) => !standsOnClearedRoad(building));
const droppedFromClearedRoads = realBuildingsInBox.length - realBuildingsOffClearedRoads.length;
const realBuildingsLeftByZones = realBuildingsOffClearedRoads.filter((building) => !isDroppedByItsZone(building));
const droppedByZones = realBuildingsOffClearedRoads.length - realBuildingsLeftByZones.length;

// The open data sometimes has the same house twice, or a small outline inside a big one. Drawn as they are,
// the two walls flicker through each other. The bigger outline stays; a smaller one mostly inside it goes.
const overlapRules = rules.realBuildingOverlaps;
const buildingIdsCorrectedByHand = new Set(reality.buildings.flatMap((correction) => correction.where.buildingIds ?? []));
const boundsOf = (outline: WorldPoint[]) => ({
  minX: Math.min(...outline.map((corner) => corner.x)),
  maxX: Math.max(...outline.map((corner) => corner.x)),
  minZ: Math.min(...outline.map((corner) => corner.z)),
  maxZ: Math.max(...outline.map((corner) => corner.z)),
});
/** What share of the smaller outline lies inside the bigger one, measured on a grid of test points. */
function coveredShare(smaller: WorldPoint[], bigger: WorldPoint[]): number {
  const bounds = boundsOf(smaller);
  let pointsInSmaller = 0;
  let pointsInBoth = 0;
  for (let x = bounds.minX + overlapRules.sampleStepMetres / 2; x < bounds.maxX; x += overlapRules.sampleStepMetres) {
    for (let z = bounds.minZ + overlapRules.sampleStepMetres / 2; z < bounds.maxZ; z += overlapRules.sampleStepMetres) {
      if (!isInsidePolygon(x, z, smaller)) continue;
      pointsInSmaller += 1;
      if (isInsidePolygon(x, z, bigger)) pointsInBoth += 1;
    }
  }
  return pointsInSmaller === 0 ? 0 : pointsInBoth / pointsInSmaller;
}
// Biggest first (hand-corrected ones before all others), so each outline is only ever tested against bigger ones that stay.
const realBuildingsBiggestFirst = realBuildingsLeftByZones
  .map((building) => ({ building, bounds: boundsOf(building.outline), area: polygonArea(building.outline), isCorrectedByHand: buildingIdsCorrectedByHand.has(building.id) }))
  .sort((first, second) => Number(second.isCorrectedByHand) - Number(first.isCorrectedByHand) || second.area - first.area);
const keptRealBuildings: typeof realBuildingsBiggestFirst = [];
for (const candidate of realBuildingsBiggestFirst) {
  const isMostlyInsideAnother =
    !candidate.isCorrectedByHand &&
    keptRealBuildings.some(
      (kept) =>
        kept.bounds.minX < candidate.bounds.maxX &&
        kept.bounds.maxX > candidate.bounds.minX &&
        kept.bounds.minZ < candidate.bounds.maxZ &&
        kept.bounds.maxZ > candidate.bounds.minZ &&
        coveredShare(candidate.building.outline, kept.building.outline) > overlapRules.dropSmallerWhenCoveredShare,
    );
  if (!isMostlyInsideAnother) keptRealBuildings.push(candidate);
}
const droppedAsOverlapping = realBuildingsLeftByZones.length - keptRealBuildings.length;

// Neighbours traced from the satellite picture often cut a little into each other: one house's corner pokes
// through the next house's wall. Such a corner is pulled back onto that wall. The smaller house gives way
// first; a house corrected by hand is left as it was looked at.
let cornersPulledBack = 0;
function pullCornersOutOf(wallsOf: WorldPoint[], poking: WorldPoint[]): WorldPoint[] {
  const pulledBack: WorldPoint[] = [];
  for (const corner of poking) {
    let placed = corner;
    if (isInsidePolygon(corner.x, corner.z, wallsOf)) {
      const onWalls = wallsOf.map((wallStart, wallIndex) => nearestPointOnSegment(corner.x, corner.z, wallStart, wallsOf[(wallIndex + 1) % wallsOf.length]));
      const nearest = onWalls.reduce((best, onWall) => (Math.hypot(onWall.x - corner.x, onWall.z - corner.z) < Math.hypot(best.x - corner.x, best.z - corner.z) ? onWall : best));
      const moveMetres = Math.hypot(nearest.x - corner.x, nearest.z - corner.z);
      if (moveMetres > 0 && moveMetres <= overlapRules.pullCornerBackAtMostMetres) {
        placed = { x: roundToDecimetre(nearest.x), z: roundToDecimetre(nearest.z) };
        cornersPulledBack += 1;
      }
    }
    // Two corners pulled onto the same spot would leave a wall of no length.
    const previous = pulledBack.at(-1);
    if (!previous || previous.x !== placed.x || previous.z !== placed.z) pulledBack.push(placed);
  }
  if (pulledBack.length > 1 && pulledBack[0].x === pulledBack.at(-1)!.x && pulledBack[0].z === pulledBack.at(-1)!.z) pulledBack.pop();
  // A house that would lose its shape (fewer than three corners, or most of its ground) keeps its old outline.
  const keepsItsShape = pulledBack.length >= 3 && polygonArea(pulledBack) >= polygonArea(poking) * overlapRules.keepAtLeastShareOfGround;
  return keepsItsShape ? pulledBack : poking;
}
for (let biggerIndex = 0; biggerIndex < keptRealBuildings.length; biggerIndex++) {
  const bigger = keptRealBuildings[biggerIndex];
  for (let smallerIndex = biggerIndex + 1; smallerIndex < keptRealBuildings.length; smallerIndex++) {
    const smaller = keptRealBuildings[smallerIndex];
    // The bounds are those from before any corner moved; corners only ever move inwards, so they still hold.
    if (bigger.bounds.minX >= smaller.bounds.maxX || bigger.bounds.maxX <= smaller.bounds.minX || bigger.bounds.minZ >= smaller.bounds.maxZ || bigger.bounds.maxZ <= smaller.bounds.minZ) continue;
    if (!smaller.isCorrectedByHand) smaller.building = { ...smaller.building, outline: pullCornersOutOf(bigger.building.outline, smaller.building.outline) };
    if (!bigger.isCorrectedByHand) bigger.building = { ...bigger.building, outline: pullCornersOutOf(smaller.building.outline, bigger.building.outline) };
  }
}
// Put back in the order the downloads had, so the map files stay comparable from one build to the next.
const tidiedRealBuildingById = new Map(keptRealBuildings.map((kept) => [kept.building.id, kept.building]));
const realBuildings = realBuildingsLeftByZones.flatMap((building) => tidiedRealBuildingById.get(building.id) ?? []);

/** The road surface of a way as one rectangle per segment (convex, so overlaps can be measured exactly). */
function roadSurfaceRectangles(way: OsmWay): WorldPoint[][] {
  const halfWidth = roadTypeOf(way).widthMetres / 2;
  const points = wayPoints(way);
  const rectangles: WorldPoint[][] = [];
  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index];
    const end = points[index + 1];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (length === 0) continue;
    const sideX = (-(end.z - start.z) / length) * halfWidth;
    const sideZ = ((end.x - start.x) / length) * halfWidth;
    rectangles.push([
      { x: start.x + sideX, z: start.z + sideZ },
      { x: end.x + sideX, z: end.z + sideZ },
      { x: end.x - sideX, z: end.z - sideZ },
      { x: start.x - sideX, z: start.z - sideZ },
    ]);
  }
  return rectangles;
}

/** True for a real building with enough of its footprint on a road marked clearBuildingsStandingOnRoad. */
function standsOnClearedRoad(building: RealBuilding): boolean {
  const footprintArea = polygonArea(building.outline);
  if (footprintArea === 0) return false;
  for (const surface of clearedRoadSurfaces) {
    // Segment rectangles overlap a little at bends, so cap at the whole footprint.
    const areaOnRoad = Math.min(footprintArea, surface.reduce((total, rectangle) => total + overlapArea(building.outline, rectangle), 0));
    if (areaOnRoad / footprintArea >= rules.clearedRoads.dropWhenShareOnRoadAtLeast) return true;
  }
  return false;
}

for (const building of realBuildings) taken.takePolygon(building.outline);

/** Every building outline placed so far, bucketed by area, so a new plot only checks its neighbours. */
const BUCKET_METRES = 25;
const outlinesByBucket = new Map<string, WorldPoint[][]>();
function bucketKeysFor(outline: WorldPoint[]): string[] {
  const xs = outline.map((point) => point.x);
  const zs = outline.map((point) => point.z);
  const keys: string[] = [];
  for (let column = Math.floor(Math.min(...xs) / BUCKET_METRES); column <= Math.floor(Math.max(...xs) / BUCKET_METRES); column++) {
    for (let row = Math.floor(Math.min(...zs) / BUCKET_METRES); row <= Math.floor(Math.max(...zs) / BUCKET_METRES); row++) keys.push(`${column},${row}`);
  }
  return keys;
}
function rememberOutline(outline: WorldPoint[]): void {
  for (const key of bucketKeysFor(outline)) {
    if (!outlinesByBucket.has(key)) outlinesByBucket.set(key, []);
    outlinesByBucket.get(key)!.push(outline);
  }
}
function outlinesNear(outline: WorldPoint[]): Set<WorldPoint[]> {
  return new Set(bucketKeysFor(outline).flatMap((key) => outlinesByBucket.get(key) ?? []));
}
for (const building of realBuildings) rememberOutline(building.outline);

// ---------------------------------------------------------------------------
// Buildings: real ones first, then generated houses on the free plots
// ---------------------------------------------------------------------------

/** The tallest a building standing on this much ground may be (generation-rules.json → buildings → mostFloorsByFootprint). */
function mostFloorsOn(footprintSquareMetres: number): number {
  const limits = rules.buildings.mostFloorsByFootprint;
  // The list runs from small to big; the last entry that starts at or below this size is the one that holds.
  return limits.filter((limit) => limit.fromSquareMetres <= footprintSquareMetres).at(-1)!.mostFloors;
}

function pickLooks(random: SeededRandom, outline: WorldPoint[]) {
  const { floors, wallColours, roofColours } = rules.buildings;
  const pick = <Value>(options: Array<{ value: Value; weight: number }>) =>
    random.pickWeighted(
      options.map((option) => option.value),
      options.map((option) => option.weight),
    );
  const wall = random.pickWeighted(wallColours, wallColours.map((option) => option.weight));
  return { floors: Math.min(pick(floors), mostFloorsOn(polygonArea(outline))), wallColour: wall.value, wallFinish: wall.finish, roofColour: pick(roofColours) };
}

/**
 * Which wall of a real outline faces a road: the one whose middle is closest to a road's
 * edge, if that's within reach. Generated plots don't need this; their front is known.
 */
function frontEdgeTowardsRoad(outline: WorldPoint[]): number | null {
  const SHORTEST_FRONT_WALL_METRES = 1.5;
  let closestEdge: number | null = null;
  let closestGap = rules.buildings.frontWallReachMetres;
  for (let edgeIndex = 0; edgeIndex < outline.length; edgeIndex++) {
    const corner = outline[edgeIndex];
    const next = outline[(edgeIndex + 1) % outline.length];
    if (Math.hypot(next.x - corner.x, next.z - corner.z) < SHORTEST_FRONT_WALL_METRES) continue;
    const middle = { x: (corner.x + next.x) / 2, z: (corner.z + next.z) / 2 };
    for (const segment of roadSegmentsNear(middle)) {
      const gapToRoad = distanceToSegment(middle.x, middle.z, segment.start, segment.end) - segment.halfWidth;
      if (gapToRoad <= closestGap) {
        closestGap = gapToRoad;
        closestEdge = edgeIndex;
      }
    }
  }
  return closestEdge;
}

function pickRooftopAndBalconies(random: SeededRandom, outline: WorldPoint[], frontEdge: number | null, floors: number) {
  const { stairRoom, balconies } = rules.buildings;
  const frontLength = frontEdge === null ? 0 : Math.hypot(outline[(frontEdge + 1) % outline.length].x - outline[frontEdge].x, outline[(frontEdge + 1) % outline.length].z - outline[frontEdge].z);
  const hasStairRoom = random.next() < stairRoom.share && polygonArea(outline) >= stairRoom.minRoofAreaSquareMetres;
  const hasBalconies = random.next() < balconies.share && floors >= 2 && frontLength >= balconies.minFrontageMetres;
  const hasLaundry = hasBalconies && random.next() < balconies.laundryShare;
  return { frontEdge, stairRoom: hasStairRoom, balconies: hasBalconies, laundry: hasLaundry };
}

function pickWaterTank(random: SeededRandom, position: WorldPoint): Building['waterTank'] {
  const { shareOfRoofs, colours } = rules.buildings.waterTanks;
  if (random.next() > shareOfRoofs) return null;
  const colour = random.pickWeighted(
    colours.map((option) => option.value),
    colours.map((option) => option.weight),
  );
  return { x: roundToDecimetre(position.x), z: roundToDecimetre(position.z), colour };
}

const buildings: Building[] = [];

for (const realBuilding of realBuildings) {
  // Neither OSM nor the satellite outlines say how tall a building is, so looks are still guessed.
  const random = new SeededRandom(realBuilding.id);
  const looks = pickLooks(random, realBuilding.outline);
  buildings.push({
    id: realBuilding.id,
    source: realBuilding.source,
    footprint: flatten(realBuilding.outline),
    ...looks,
    waterTank: pickWaterTank(random, centreOf(realBuilding.outline)),
    shopFront: random.next() < shopChanceForOutline(realBuilding.outline),
    ...pickRooftopAndBalconies(random, realBuilding.outline, frontEdgeTowardsRoad(realBuilding.outline), looks.floors),
  });
}

/**
 * Walks along one side of a road segment, cutting it into plots. Each plot goes
 * as deep as the free land allows (up to a random limit), so the backs of houses
 * from two neighbouring galis meet in the middle of the block, like they do here.
 */
function fillPlotsAlongSegment(way: OsmWay, segmentIndex: number, start: WorldPoint, end: WorldPoint, side: 1 | -1): void {
  const { plots } = rules;
  const segmentLength = Math.hypot(end.x - start.x, end.z - start.z);
  const along = { x: (end.x - start.x) / segmentLength, z: (end.z - start.z) / segmentLength };
  const away = { x: -along.z * side, z: along.x * side };
  const frontEdgeOffset = roadTypeOf(way).widthMetres / 2 + rules.gapBetweenRoadAndHouseMetres;

  // A point on the plot, `across` metres along the road and `deep` metres back from it.
  const pointOnPlot = (plotStart: number, across: number, deep: number): WorldPoint => ({
    x: start.x + along.x * (plotStart + across) + away.x * (frontEdgeOffset + deep),
    z: start.z + along.z * (plotStart + across) + away.z * (frontEdgeOffset + deep),
  });

  const sampleStep = taken.cellMetres;
  // Rounded the same way the map files store them, so the overlap check sees exactly what gets saved.
  const plotCorners = (plotStart: number, frontage: number, depth: number): WorldPoint[] =>
    [pointOnPlot(plotStart, 0, 0), pointOnPlot(plotStart, frontage, 0), pointOnPlot(plotStart, frontage, depth), pointOnPlot(plotStart, 0, depth)].map(
      (corner) => ({ x: roundToDecimetre(corner.x), z: roundToDecimetre(corner.z) }),
    );

  /** The deepest the plot can be without overlapping a building already placed, or 0 if even the shallowest overlaps. */
  const fitPlotDepth = (plotStart: number, frontage: number, grownDepth: number): number => {
    for (let depth = grownDepth; depth >= plots.minDepthMetres; depth -= sampleStep) {
      const rectangle = plotCorners(plotStart, frontage, depth);
      let overlap = 0;
      for (const outline of outlinesNear(rectangle)) overlap += overlapArea(outline, rectangle);
      // Parks and water too: the grid keeps a plot out of them only to the nearest cell, which can leave a corner inside.
      for (const area of areas) overlap += overlapArea(area.points, rectangle);
      if (overlap <= plots.maxOverlapSquareMetres) return depth;
    }
    return 0;
  };

  let plotStart = 0;
  while (segmentLength - plotStart >= plots.shortestFrontageMetres) {
    const random = new SeededRandom(`plot:${way.id}:${segmentIndex}:${side}:${plotStart.toFixed(1)}`);
    const frontage = Math.min(random.between(plots.frontageMetres.min, plots.frontageMetres.max), segmentLength - plotStart);
    const depthLimit = random.between(plots.maxDepthMetres.min, plots.maxDepthMetres.max);

    // Step back from the road one grid cell at a time until a road, water or real building is in the way…
    let grownDepth = 0;
    while (grownDepth + sampleStep <= depthLimit) {
      const rowDeep = grownDepth + sampleStep / 2;
      let rowIsClear = true;
      for (let across = sampleStep / 2; across < frontage; across += sampleStep) {
        const point = pointOnPlot(plotStart, across, rowDeep);
        if (!taken.hasNothingHard(point.x, point.z)) {
          rowIsClear = false;
          break;
        }
      }
      if (!rowIsClear) break;
      grownDepth += sampleStep;
    }
    // …then pull back until it overlaps no building, checked exactly rather than on the grid.
    const depth = fitPlotDepth(plotStart, frontage, grownDepth);

    const plotCentre = pointOnPlot(plotStart, frontage / 2, depth / 2);
    if (depth >= plots.minDepthMetres && looksBuiltUp(plotCentre.x, plotCentre.z) && !isInZoneWith('noGeneratedHouses', plotCentre)) {
      const corners = plotCorners(plotStart, frontage, depth);
      taken.takePolygon(corners, CellContents.GeneratedHouse);
      rememberOutline(corners);
      const looks = pickLooks(random, corners);
      const FRONT_EDGE_OF_A_PLOT = 0; // A plot's first two corners are on the road side.
      buildings.push({
        id: `generated-${way.id}-${segmentIndex}-${side}-${plotStart.toFixed(1)}`,
        source: 'generated',
        footprint: flatten(corners),
        ...looks,
        waterTank: pickWaterTank(random, pointOnPlot(plotStart, random.between(1, frontage - 1), random.between(1, depth - 1))),
        shopFront: random.next() < shopChanceAlong(way),
        ...pickRooftopAndBalconies(random, corners, FRONT_EDGE_OF_A_PLOT, looks.floors),
      });
    }
    plotStart += frontage;
  }
}

// Wider roads go first so they get the corner plots, like in real life.
const roadsLinedWithHouses = roadWays
  .filter((way) => rules.roadTypes[way.tags!.highway].housesAlongside)
  .sort((first, second) => roadTypeOf(second).widthMetres - roadTypeOf(first).widthMetres || first.id - second.id);

for (const way of roadsLinedWithHouses) {
  const points = wayPoints(way);
  for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex++) {
    for (const side of [1, -1] as const) {
      fillPlotsAlongSegment(way, segmentIndex, points[segmentIndex], points[segmentIndex + 1], side);
    }
  }
}

// ---------------------------------------------------------------------------
// Building corrections from data/reality/buildings.json (applied last, so they win)
// ---------------------------------------------------------------------------

for (const correction of reality.buildings) {
  const wantedIds = new Set(correction.where.buildingIds ?? []);
  const facingRoadIds = new Set(correction.where.facingRoadWayIds ?? []);
  let matched = 0;
  for (const building of buildings) {
    const outline: WorldPoint[] = [];
    for (let index = 0; index < building.footprint.length; index += 2) outline.push({ x: building.footprint[index], z: building.footprint[index + 1] });
    const isWanted = wantedIds.has(building.id) || (facingRoadIds.size > 0 && roadsTouching(outline).some((way) => facingRoadIds.has(way.id)));
    if (!isWanted) continue;
    Object.assign(building, correction.set);
    matched++;
  }
  console.log(`Building correction "${correction.name}": ${matched} buildings changed`);
}

// ---------------------------------------------------------------------------
// Trees, wherever the satellite land cover sees trees and nothing else is there
// ---------------------------------------------------------------------------

const trees: Array<WorldPoint & { heightMetres: number }> = [];
if (landCover) {
  for (let row = 0; row < landCover.rows; row++) {
    for (let column = 0; column < landCover.columns; column++) {
      if (landCover.classes[row * landCover.columns + column] !== rules.landCover.treesClass) continue;
      const random = new SeededRandom(`trees:${row}:${column}`);
      for (let attempt = 0; attempt < rules.trees.perTreeCell; attempt++) {
        const lat = landCover.north - (row + random.next()) * landCover.degreesPerRow;
        const lon = landCover.west + (column + random.next()) * landCover.degreesPerColumn;
        const position = toWorld(lat, lon);
        const heightMetres = random.between(rules.trees.heightMetres.min, rules.trees.heightMetres.max);
        if (!taken.isFree(position.x, position.z) || isInZoneWith('noTrees', position)) continue;
        trees.push({ ...position, heightMetres });
        taken.takeAlongLine([position, position], rules.trees.clearanceMetres);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Street furniture: electric poles, overhead wires, parked vehicles
// ---------------------------------------------------------------------------

/**
 * Walks along a line, calling `visit` at the first stop and then after every gap.
 * `direction` is the line's direction at that spot, `distanceAlong` how far along it is.
 */
function walkAlong(line: WorldPoint[], firstStop: number, nextGap: () => number, visit: (point: WorldPoint, direction: WorldPoint, distanceAlong: number, totalLength: number) => void): void {
  const segmentLengths = line.slice(0, -1).map((point, index) => Math.hypot(line[index + 1].x - point.x, line[index + 1].z - point.z));
  const totalLength = segmentLengths.reduce((sum, length) => sum + length, 0);
  let stop = firstStop;
  let segmentIndex = 0;
  let segmentStart = 0;
  while (stop < totalLength && segmentIndex < segmentLengths.length) {
    if (stop > segmentStart + segmentLengths[segmentIndex]) {
      segmentStart += segmentLengths[segmentIndex];
      segmentIndex++;
      continue;
    }
    const length = segmentLengths[segmentIndex];
    if (length > 0) {
      const start = line[segmentIndex];
      const end = line[segmentIndex + 1];
      const direction = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
      const along = stop - segmentStart;
      visit({ x: start.x + direction.x * along, z: start.z + direction.z * along }, direction, stop, totalLength);
    }
    stop += nextGap();
  }
}

// ---------------------------------------------------------------------------
// The nala: one canal is dug into the ground, with a broken wall and garbage along its banks
// ---------------------------------------------------------------------------

const nalaRules = rules.nala;
const roundToCentimetre = (value: number) => Math.round(value * 100) / 100;

/**
 * Cuts the nala's stretch along the map out of its OSM line and decides everything about it:
 * the uneven bed, each piece of wall, each bit of litter. The far ends of the line stay
 * ordinary water lines, painted flat. Null when the line never comes near the map.
 */
function buildNala(): Nala | null {
  const wholeLine = waterLines.find((waterLine) => waterLine.osmWayId === nalaRules.osmWayId);
  if (!wholeLine) throw new Error(`generation-rules.json → nala → osmWayId ${nalaRules.osmWayId} is not a waterway in the OSM download`);
  const random = new SeededRandom(`nala:${nalaRules.osmWayId}`);
  const sampleEvery = nalaRules.sampleEveryMetres;

  // Evenly spaced points down the line; the sunken stretch is the run of them near the map.
  const reach = nalaRules.sunkenBeyondMapMetres;
  const isNearMap = (point: WorldPoint) => point.x >= bounds.minX - reach && point.x <= bounds.maxX + reach && point.z >= bounds.minZ - reach && point.z <= bounds.maxZ + reach;
  const sunkenPoints: Array<WorldPoint & { distanceAlong: number }> = [];
  let hasLeftTheMap = false;
  walkAlong(wholeLine.linePoints, 0, () => sampleEvery, (point, _direction, distanceAlong) => {
    if (isNearMap(point) && !hasLeftTheMap) sunkenPoints.push({ x: roundToDecimetre(point.x), z: roundToDecimetre(point.z), distanceAlong });
    else if (sunkenPoints.length > 0) hasLeftTheMap = true;
  });
  if (sunkenPoints.length < 2) return null;

  // What is left of the line on either side of the sunken stretch.
  const sunkenFrom = sunkenPoints[0].distanceAlong;
  const sunkenTo = sunkenPoints[sunkenPoints.length - 1].distanceAlong;
  const pointsBefore: WorldPoint[] = [];
  const pointsAfter: WorldPoint[] = [];
  let distanceAlong = 0;
  wholeLine.linePoints.forEach((point, index) => {
    if (index > 0) distanceAlong += Math.hypot(point.x - wholeLine.linePoints[index - 1].x, point.z - wholeLine.linePoints[index - 1].z);
    if (distanceAlong < sunkenFrom) pointsBefore.push(point);
    if (distanceAlong > sunkenTo) pointsAfter.push(point);
  });
  waterLines.splice(waterLines.indexOf(wholeLine), 1);
  const farEnds = [
    [...pointsBefore, sunkenPoints[0]],
    [sunkenPoints[sunkenPoints.length - 1], ...pointsAfter],
  ];
  for (const linePoints of farEnds) {
    if (linePoints.length >= 2) waterLines.push({ ...wholeLine, linePoints, isNala: true });
  }

  // The bed: a new depth every few points, sloping evenly from one to the next, for each of the three lanes across.
  const pointsPerDepth = Math.max(1, Math.round(nalaRules.bedChangesEveryMetres / sampleEvery));
  const pickedDepthCount = Math.ceil((sunkenPoints.length - 1) / pointsPerDepth) + 1;
  const pickedDepthsByLane = [0, 1, 2].map(() => Array.from({ length: pickedDepthCount }, () => random.between(nalaRules.bedDepthMetres.min, nalaRules.bedDepthMetres.max)));
  const bedDepthsMetres = sunkenPoints.flatMap((_, pointIndex) =>
    pickedDepthsByLane.map((pickedDepths) => {
      const pickedBefore = Math.floor(pointIndex / pointsPerDepth);
      const shareToNext = pointIndex / pointsPerDepth - pickedBefore;
      const depthAfter = pickedDepths[Math.min(pickedDepthCount - 1, pickedBefore + 1)];
      return roundToCentimetre(pickedDepths[pickedBefore] + (depthAfter - pickedDepths[pickedBefore]) * shareToNext);
    }),
  );

  const nala: Nala = {
    name: wholeLine.name,
    waterWidthMetres: wholeLine.widthMetres,
    bankWidthMetres: nalaRules.bankWidthMetres,
    waterSurfaceBelowGroundMetres: nalaRules.waterSurfaceBelowGroundMetres,
    centreLine: flatten(sunkenPoints),
    bedDepthsMetres,
    walls: [],
    litter: {},
  };
  const shape = new NalaShape(nala);
  const lengthMetres = (sunkenPoints.length - 1) * sampleEvery;
  const spotAlong = (metresAlong: number, rightMetres: number) => shape.pointAt(metresAlong / sampleEvery, rightMetres);
  const banks = [
    { name: 'left', rightwards: -1 },
    { name: 'right', rightwards: 1 },
  ];

  // The wall along each bank, piece by piece: standing, crumbled to rubble, or gone.
  const wallRules = nalaRules.wall;
  for (const bank of banks) {
    let pieceFrom = 0;
    while (pieceFrom < lengthMetres) {
      const roll = random.next();
      const isMissing = roll < wallRules.missingShare;
      const isCrumbled = !isMissing && roll < wallRules.missingShare + wallRules.crumbledShare;
      let pieceLength = random.between(wallRules.pieceLengthMetres.min, wallRules.pieceLengthMetres.max);
      if (isMissing || isCrumbled) pieceLength = Math.max(pieceLength, wallRules.brokenPieceAtLeastMetres);
      const pieceTo = Math.min(lengthMetres, pieceFrom + pieceLength);
      if (!isMissing) {
        const start = spotAlong(pieceFrom, bank.rightwards * shape.wallOffsetMetres);
        const end = spotAlong(pieceTo, bank.rightwards * shape.wallOffsetMetres);
        const heightRange = isCrumbled ? wallRules.crumbledHeightMetres : wallRules.heightMetres;
        nala.walls.push(roundToDecimetre(start.x), roundToDecimetre(start.z), roundToDecimetre(end.x), roundToDecimetre(end.z), roundToCentimetre(random.between(heightRange.min, heightRange.max)), isCrumbled ? 0 : 1);
      }
      pieceFrom = pieceTo;
    }
  }

  // Garbage, bushes and gobar scattered over each bank, and plastic floating near the edge.
  for (const [kind, litterRule] of Object.entries(nalaRules.litter.kinds)) {
    if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`generation-rules.json → nala → litter has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
    const spots: number[] = [];
    for (const bank of banks) {
      const howMany = Math.round((litterRule.perHundredMetres * lengthMetres) / 100);
      for (let count = 0; count < howMany; count++) {
        const fromWallMetres = random.between(litterRule.fromWallShare.min, litterRule.fromWallShare.max) * nalaRules.bankWidthMetres;
        const spot = spotAlong(random.between(0, lengthMetres), bank.rightwards * (shape.wallOffsetMetres - fromWallMetres));
        spots.push(roundToDecimetre(spot.x), roundToDecimetre(spot.z), roundToCentimetre(random.between(litterRule.sizeMetres.min, litterRule.sizeMetres.max)), Math.round(random.between(0, 360)));
      }
    }
    nala.litter[kind] = spots;
  }
  return nala;
}
const nala = buildNala();
const nalaShape = nala ? new NalaShape(nala) : null;

const isOnABuilding = (point: WorldPoint) => [...outlinesNear([point])].some((outline) => isInsidePolygon(point.x, point.z, outline));
// "Water" for anything placed on the street (poles, parked vehicles, road details) includes the nala, bank to bank.
const isInWater = (point: WorldPoint) =>
  areas.some((area) => area.kind === 'water' && isInsidePolygon(point.x, point.z, area.points)) || (nalaShape?.isInside(point.x, point.z) ?? false);
const pickInt = (random: SeededRandom, range: { min: number; max: number }) => Math.floor(random.between(range.min, range.max + 1));
/** Compass heading of a direction: 0 = facing north (-z), 90 = east (+x). */
const compassHeading = (direction: WorldPoint) => (Math.atan2(direction.x, -direction.z) * 180) / Math.PI;

// ---- The roadside: fences, rows of trees and single things placed by hand (data/reality/roadside.json) ----

interface FencePiece extends WorldPoint {
  kind: string;
  headingDegrees: number;
  lengthMetres: number;
}
const fencePieces: FencePiece[] = [];
for (const fence of fenceLines) {
  if (!streetStyles.fences.kinds[fence.kind]) throw new Error(`roadside.json → fences "${fence.name}": kind "${fence.kind}" has no look in street-styles.json → fences → kinds`);
  // A road that crosses the line goes through the fence, the way a real lane has its opening.
  const isCrossedByRoad = (spot: WorldPoint) =>
    roadSegmentsNear(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + roadsideRules.fenceOpenBeyondRoadEdgeMetres);
  for (let cornerNumber = 0; cornerNumber < fence.points.length - 1; cornerNumber++) {
    const start = fence.points[cornerNumber];
    const end = fence.points[cornerNumber + 1];
    const runLength = Math.hypot(end.x - start.x, end.z - start.z);
    if (runLength === 0) continue;
    const direction = { x: (end.x - start.x) / runLength, z: (end.z - start.z) / runLength };
    // Each straight run is cut into equal pieces, so the fence ends exactly on its corners.
    const pieceCount = Math.max(1, Math.round(runLength / roadsideRules.fencePieceLengthMetres));
    const pieceLength = runLength / pieceCount;
    for (let pieceNumber = 0; pieceNumber < pieceCount; pieceNumber++) {
      const alongAt = (share: number): WorldPoint => ({ x: start.x + direction.x * (pieceNumber + share) * pieceLength, z: start.z + direction.z * (pieceNumber + share) * pieceLength });
      const middle = alongAt(0.5);
      if ([alongAt(0), middle, alongAt(1)].some((spot) => !isInsideMapBox(spot) || isCrossedByRoad(spot) || isInWater(spot))) continue;
      fencePieces.push({
        kind: fence.kind,
        x: roundToCentimetre(middle.x),
        z: roundToCentimetre(middle.z),
        headingDegrees: roundToDecimetre(compassHeading(direction)),
        lengthMetres: roundToCentimetre(pieceLength),
      });
    }
  }
}

let treesInRows = 0;
for (const treeRow of reality.roadside.treeRows) {
  const random = new SeededRandom(`tree-row:${treeRow.name}`);
  const rowLine = treeRow.line.map(({ lat, lon }) => toWorld(lat, lon));
  walkAlong(rowLine, random.between(0, treeRow.gapMetres.min), () => random.between(treeRow.gapMetres.min, treeRow.gapMetres.max), (position) => {
    const heightMetres = random.between(rules.trees.heightMetres.min, rules.trees.heightMetres.max);
    // A park's ground counts as taken, and a row may well run along a park's edge: so only what is solid stops a tree here.
    const isBlocked =
      !isInsideMapBox(position) ||
      isOnABuilding(position) ||
      isInWater(position) ||
      roadSegmentsNear(position).some((segment) => distanceToSegment(position.x, position.z, segment.start, segment.end) < segment.halfWidth + rules.trees.clearanceMetres / 2);
    if (isBlocked || trees.some((tree) => Math.hypot(tree.x - position.x, tree.z - position.z) < rules.trees.clearanceMetres)) return;
    trees.push({ ...position, heightMetres });
    taken.takeAlongLine([position, position], rules.trees.clearanceMetres);
    treesInRows++;
  });
}

const roadsideThings = roadsideThingSpots.map((thing) => ({ kind: thing.kind, x: roundToDecimetre(thing.spot.x), z: roundToDecimetre(thing.spot.z), headingDegrees: thing.headingDegrees }));

// ---- People who stay put: those placed by hand, and shopkeepers sitting out front ----

const shopkeeperRules = rules.shopkeepers;
const stillPeople: ChunkData['stillPeople'] = (reality.roadside.people ?? []).map((person) => {
  const spot = toWorld(person.at.lat, person.at.lon);
  return { type: person.type, x: roundToDecimetre(spot.x), z: roundToDecimetre(spot.z), headingDegrees: person.headingDegrees, pose: person.pose };
});
const peoplePlacedByHand = stillPeople.length;
// Someone placed inside a wall shows up in the game as a pair of legs sticking out of it: say so here instead.
for (const person of reality.roadside.people ?? []) {
  const spot = toWorld(person.at.lat, person.at.lon);
  if (isOnABuilding(spot)) console.warn(`roadside.json → people "${person.name}" stands inside a building; move them`);
}
for (const building of buildings) {
  if (!building.shopFront || building.frontEdge === null) continue;
  const random = new SeededRandom(`shopkeeper:${building.id}`);
  if (random.next() >= shopkeeperRules.shareOfShopFronts) continue;
  const outline = pointsFromFlat(building.footprint);
  const frontStart = outline[building.frontEdge];
  const frontEnd = outline[(building.frontEdge + 1) % outline.length];
  const frontLength = Math.hypot(frontEnd.x - frontStart.x, frontEnd.z - frontStart.z);
  if (frontLength === 0) continue;
  const shareAlongFront = random.between(shopkeeperRules.alongFrontShare.min, shopkeeperRules.alongFrontShare.max);
  const onFront = { x: frontStart.x + (frontEnd.x - frontStart.x) * shareAlongFront, z: frontStart.z + (frontEnd.z - frontStart.z) * shareAlongFront };
  // Out of the shop = square to the front wall, on the side away from the middle of the building.
  const middle = { x: outline.reduce((sum, corner) => sum + corner.x, 0) / outline.length, z: outline.reduce((sum, corner) => sum + corner.z, 0) / outline.length };
  const squareToFront = { x: -(frontEnd.z - frontStart.z) / frontLength, z: (frontEnd.x - frontStart.x) / frontLength };
  const pointsOut = squareToFront.x * (onFront.x - middle.x) + squareToFront.z * (onFront.z - middle.z) > 0;
  const outOfShop = pointsOut ? squareToFront : { x: -squareToFront.x, z: -squareToFront.z };
  const spot = { x: roundToDecimetre(onFront.x + outOfShop.x * shopkeeperRules.outFromShopFrontMetres), z: roundToDecimetre(onFront.z + outOfShop.z * shopkeeperRules.outFromShopFrontMetres) };
  if (!isInsideMapBox(spot) || isOnABuilding(spot) || isInWater(spot)) continue;
  // Sitting at the edge of the road is how it is done; sitting in the path of the traffic is not.
  if (roadSegmentsNear(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth - shopkeeperRules.mayStandIntoRoadMetres)) continue;
  if (roadsideThingSpots.some((thing) => Math.hypot(thing.spot.x - spot.x, thing.spot.z - spot.z) < Math.max(thing.look.solidAlongMetres, thing.look.solidAcrossMetres) / 2)) continue;
  stillPeople.push({
    type: random.pickWeighted(shopkeeperRules.types, shopkeeperRules.types.map((option) => option.weight)).value,
    x: spot.x,
    z: spot.z,
    // Facing out of the shop, towards the street. 0 = north, which is -z.
    headingDegrees: Math.round((Math.atan2(outOfShop.x, -outOfShop.z) * 180) / Math.PI),
    pose: 'sitting',
  });
}
/** A parked vehicle must not stand on someone who stays put, nor on a thing placed by hand (a loaded thela, a transformer). */
function isTakenByPeopleOrThings(spot: WorldPoint): boolean {
  return (
    stillPeople.some((person) => Math.hypot(person.x - spot.x, person.z - spot.z) < shopkeeperRules.keepParkedVehiclesClearMetres) ||
    roadsideThingSpots.some((thing) => Math.hypot(thing.spot.x - spot.x, thing.spot.z - spot.z) < Math.max(thing.look.solidAlongMetres, thing.look.solidAcrossMetres) / 2 + shopkeeperRules.keepParkedVehiclesClearMetres)
  );
}

// ---- Electric poles and overhead wires ----

interface Point3 {
  x: number;
  y: number;
  z: number;
}
const poles: Array<WorldPoint & { heightMetres: number }> = [];
const wires: Array<{ from: Point3; to: Point3 }> = [];

// The middle of each building's road-facing wall, for wires that run down to the houses.
const floorHeight = buildingStyles.floorHeightMetres;
const frontWalls = buildings
  .filter((building) => building.frontEdge !== null)
  .map((building) => {
    const outline = pointsFromFlat(building.footprint);
    const start = outline[building.frontEdge!];
    const end = outline[(building.frontEdge! + 1) % outline.length];
    // Cables come in just above the ground floor, or under the roof of a one-storey house.
    const attachHeight = Math.min(building.floors * floorHeight - 0.5, floorHeight + 1.2);
    return { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2, attachHeight };
  });

const poleRules = rules.poles;
for (const way of roadWays) {
  const { kind, widthMetres } = roadTypeOf(way);
  if (!poleRules.onRoadKinds.includes(kind) || widthMetres < poleRules.minRoadWidthMetres) continue;
  const random = new SeededRandom(`poles:${way.id}`);
  // Poles run along one side of a gali, not both.
  const side = random.next() < 0.5 ? 1 : -1;
  const edgeOffset = widthMetres / 2 - poleRules.insetFromRoadEdgeMetres;
  let previousPole: (WorldPoint & { heightMetres: number }) | null = null;

  walkAlong(wayPoints(way), random.between(0, poleRules.spacingMetres.min), () => random.between(poleRules.spacingMetres.min, poleRules.spacingMetres.max), (point, direction) => {
    // Rounded the way the map files store it, so the checks below test exactly what gets saved.
    const pole = {
      x: roundToDecimetre(point.x - direction.z * side * edgeOffset),
      z: roundToDecimetre(point.z + direction.x * side * edgeOffset),
      heightMetres: random.between(poleRules.heightMetres.min, poleRules.heightMetres.max),
    };
    if (!isInsideMapBox(pole) || isOnABuilding(pole) || isInWater(pole)) {
      previousPole = null;
      return;
    }
    poles.push(pole);

    // Cables from the previous pole on this road, hung one below the other.
    if (previousPole) {
      const cableCount = pickInt(random, poleRules.cablesBetweenPoles);
      const topOfLowerPole = Math.min(previousPole.heightMetres, pole.heightMetres) - 0.3;
      for (let cable = 0; cable < cableCount; cable++) {
        const height = topOfLowerPole - cable * streetStyles.wires.cableSpacingMetres;
        wires.push({ from: { x: previousPole.x, y: height, z: previousPole.z }, to: { x: pole.x, y: height, z: pole.z } });
      }
    }
    previousPole = pole;

    // Service cables down to a few of the nearest houses.
    const nearbyFronts = frontWalls
      .map((front) => ({ front, distance: Math.hypot(front.x - pole.x, front.z - pole.z) }))
      .filter((candidate) => candidate.distance <= poleRules.houseConnectionReachMetres)
      .sort((first, second) => first.distance - second.distance)
      .slice(0, pickInt(random, poleRules.houseConnectionsPerPole));
    for (const { front } of nearbyFronts) {
      wires.push({ from: { x: pole.x, y: pole.heightMetres - 0.8, z: pole.z }, to: { x: front.x, y: front.attachHeight, z: front.z } });
    }
  });
}

const parkedVehicles: ParkedVehicle[] = [];
const modelsOfKind = vehicleModelsOfKind;
const parking = rules.parkedVehicles;

/** Which vehicle stands in a parking spot: first the kind (car, scooter…), then the model of that kind (Swift, Alto…). */
function pickParkedModel(random: SeededRandom, kindsToPickFrom: Array<{ value: string; weight: number }>) {
  const kind = random.pickWeighted(
    kindsToPickFrom.map((option) => option.value),
    kindsToPickFrom.map((option) => option.weight),
  );
  const modelsToPickFrom = modelsOfKind(kind);
  if (modelsToPickFrom.length === 0) throw new Error(`generation-rules.json parks a "${kind}", but no vehicle in street-styles.json is of that kind`);
  const type = random.pickWeighted(
    modelsToPickFrom.map(([modelName]) => modelName),
    modelsToPickFrom.map(([, model]) => model.commonness ?? 1),
  );
  return { type, model: streetStyles.vehicles[type] };
}

function pickParkedColour(random: SeededRandom, model: (typeof streetStyles.vehicles)[string]): string {
  const coloursToPickFrom = model.colours ?? parking.colours;
  return random.pickWeighted(
    coloursToPickFrom.map((option) => option.value),
    coloursToPickFrom.map((option) => option.weight),
  );
}

/** The four corners of a vehicle standing at `centre` and pointing along `direction`, to check the ground under all of it. */
function parkedVehicleCorners(centre: WorldPoint, direction: WorldPoint, model: { lengthMetres: number; widthMetres: number }): WorldPoint[] {
  const halfLength = model.lengthMetres / 2;
  const halfWidth = model.widthMetres / 2;
  return [
    [halfLength, halfWidth],
    [halfLength, -halfWidth],
    [-halfLength, halfWidth],
    [-halfLength, -halfWidth],
  ].map(([along, across]) => ({ x: centre.x + direction.x * along - direction.z * across, z: centre.z + direction.z * along + direction.x * across }));
}
for (const way of roadWays) {
  const { kind, widthMetres } = roadTypeOf(way);
  const parkingHere = parking.byRoadKind[kind];
  if (!parkingHere) continue;
  const allowedKinds =
    widthMetres < parking.twoWheelersOnlyBelowRoadWidthMetres ? parkingHere.types.filter((option) => modelsOfKind(option.value).every(([, model]) => model.twoWheeler)) : parkingHere.types;
  if (allowedKinds.length === 0) continue;
  const random = new SeededRandom(`parking:${way.id}`);
  let vehicleNumberOnRoad = 0;

  const gapMetres = roadCorrectionByWayId.get(way.id)?.parkedVehicleGapMetres ?? parkingHere.gapMetres;
  walkAlong(wayPoints(way), parking.keepClearOfRoadEndsMetres, () => random.between(gapMetres.min, gapMetres.max), (point, direction, distanceAlong, totalLength) => {
    if (distanceAlong > totalLength - parking.keepClearOfRoadEndsMetres) return;
    const { type, model } = pickParkedModel(random, allowedKinds);
    const side = random.next() < 0.5 ? 1 : -1;
    const offset = widthMetres / 2 - model.widthMetres / 2 - parking.insetFromRoadEdgeMetres;
    if (offset <= 0) return;
    // Rounded the way the map files store it, so the checks below test exactly what gets saved.
    const centre = { x: roundToDecimetre(point.x - direction.z * side * offset), z: roundToDecimetre(point.z + direction.x * side * offset) };

    // All of the vehicle must be parked on open road.
    if ([centre, ...parkedVehicleCorners(centre, direction, model)].some((spot) => !isInsideMapBox(spot) || isOnABuilding(spot) || isInWater(spot))) return;
    if (isTakenByPeopleOrThings(centre)) return;
    if (poles.some((pole) => Math.hypot(pole.x - centre.x, pole.z - centre.z) < parking.keepClearOfPolesMetres + model.lengthMetres / 2)) return;

    const roadHeading = compassHeading(direction);
    const facesBackwards = random.next() < 0.5;
    const wobble = random.between(-parking.headingWobbleDegrees, parking.headingWobbleDegrees);
    const colour = pickParkedColour(random, model);
    parkedVehicles.push({
      // Stable as long as the OSM road and the parking rules don't change.
      id: `parked-${way.id}-${vehicleNumberOnRoad++}`,
      type,
      x: centre.x,
      z: centre.z,
      headingDegrees: Math.round((roadHeading + (facesBackwards ? 180 : 0) + wobble + 360) % 360),
      colour,
    });
  });
}

// ---------------------------------------------------------------------------
// Parking grounds: zones of open ground where vehicles stand in rows, some of them under tin sheds
// ---------------------------------------------------------------------------

interface Shed extends WorldPoint {
  headingDegrees: number;
  lengthMetres: number;
  depthMetres: number;
  heightMetres: number;
}
const sheds: Shed[] = [];
const groundParking = rules.parkingGrounds;
zoneOutlines.forEach((zone, zoneNumber) => {
  if (!zone.parkingGround) return;
  const random = new SeededRandom(`parking-ground:${zone.name}`);
  const rowsHeadingRadians = (zone.parkingGround.rowsHeadingDegrees * Math.PI) / 180;
  // Compass heading (0 = north = -z, 90 = east = +x) to a direction on the ground; rows are counted off to its right.
  const alongRows = { x: Math.sin(rowsHeadingRadians), z: -Math.cos(rowsHeadingRadians) };
  const acrossRows = { x: -alongRows.z, z: alongRows.x };
  const spotAt = (alongMetres: number, acrossMetres: number): WorldPoint => ({
    x: roundToDecimetre(alongRows.x * alongMetres + acrossRows.x * acrossMetres),
    z: roundToDecimetre(alongRows.z * alongMetres + acrossRows.z * acrossMetres),
  });
  // The zone measured along and across its rows, to know where the rows begin and end.
  const alongs = zone.points.map((point) => point.x * alongRows.x + point.z * alongRows.z);
  const acrosses = zone.points.map((point) => point.x * acrossRows.x + point.z * acrossRows.z);
  // Open = inside the zone with no road, building, tree or water there.
  const isOpenGround = (spot: WorldPoint) => isInsidePolygon(spot.x, spot.z, zone.points) && taken.isFree(spot.x, spot.z);
  const { bayWidthMetres, sheds: shedRules } = groundParking;
  const rowGapMetres = zone.parkingGround.rowGapMetres ?? groundParking.rowGapMetres;
  let vehicleNumberInZone = 0;

  for (let rowAcross = Math.min(...acrosses) + rowGapMetres / 2; rowAcross < Math.max(...acrosses); rowAcross += rowGapMetres) {
    let baysLeftUnderShed = 0;
    for (let bayAlong = Math.min(...alongs) + bayWidthMetres / 2; bayAlong < Math.max(...alongs); bayAlong += bayWidthMetres) {
      if (baysLeftUnderShed > 0) {
        baysLeftUnderShed--;
      } else if (!zone.parkingGround.withoutSheds && random.next() < shedRules.startShare) {
        const bayCount = pickInt(random, shedRules.baysLong);
        const lengthMetres = bayCount * bayWidthMetres;
        const heightMetres = roundToDecimetre(random.between(shedRules.heightMetres.min, shedRules.heightMetres.max));
        const firstBayEdge = bayAlong - bayWidthMetres / 2;
        // The roof's four corners and the middle of every bay under it must be open ground.
        const spotsUnderRoof = [-1, 1].flatMap((side) => [spotAt(firstBayEdge, rowAcross + (side * shedRules.depthMetres) / 2), spotAt(firstBayEdge + lengthMetres, rowAcross + (side * shedRules.depthMetres) / 2)]);
        for (let bay = 0; bay < bayCount; bay++) spotsUnderRoof.push(spotAt(bayAlong + bay * bayWidthMetres, rowAcross));
        if (spotsUnderRoof.every(isOpenGround)) {
          sheds.push({ ...spotAt(firstBayEdge + lengthMetres / 2, rowAcross), headingDegrees: zone.parkingGround.rowsHeadingDegrees, lengthMetres: roundToDecimetre(lengthMetres), depthMetres: shedRules.depthMetres, heightMetres });
          baysLeftUnderShed = bayCount - 1;
        }
      }

      if (random.next() >= (zone.parkingGround.filledShare ?? groundParking.filledShare)) continue;
      const { type, model } = pickParkedModel(random, zone.parkingGround.types ?? groundParking.types);
      // Nose to the row, from one side or the other.
      const nosesIn = random.next() < 0.5 ? 1 : -1;
      const facing = { x: acrossRows.x * nosesIn, z: acrossRows.z * nosesIn };
      const wobble = random.between(-parking.headingWobbleDegrees, parking.headingWobbleDegrees);
      const colour = pickParkedColour(random, model);
      const centre = spotAt(bayAlong, rowAcross);
      if ([centre, ...parkedVehicleCorners(centre, facing, model)].some((spot) => !isOpenGround(spot))) continue;
      parkedVehicles.push({
        // Stable as long as the zone's name, its outline and the parking rules don't change.
        id: `parked-ground-${zoneNumber}-${vehicleNumberInZone++}`,
        type,
        x: centre.x,
        z: centre.z,
        headingDegrees: Math.round((compassHeading(facing) + wobble + 360) % 360),
        colour,
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Dump yards: zones of open ground covered in kachra
// ---------------------------------------------------------------------------

const isOnARoad = (point: WorldPoint) => roadSegmentsNear(point).some((segment) => distanceToSegment(point.x, point.z, segment.start, segment.end) <= segment.halfWidth);
const groundLitter: Record<string, number[]> = {};
for (const zone of zoneOutlines) {
  if (!zone.dumpYard) continue;
  const random = new SeededRandom(`dump-yard:${zone.name}`);
  const xs = zone.points.map((point) => point.x);
  const zs = zone.points.map((point) => point.z);
  const areaSquareMetres = polygonArea(zone.points);
  for (const [kind, kindRule] of Object.entries(rules.dumpYards.kinds)) {
    if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`generation-rules.json → dumpYards has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
    const howMany = Math.round((kindRule.perHundredSquareMetres * areaSquareMetres) / 100);
    const spots = (groundLitter[kind] ??= []);
    // Spots are tried at random and kept when they fall on open ground. The tries are capped, in case most of a zone turns out to be road or water.
    const mostTries = howMany * 10;
    for (let placed = 0, tries = 0; placed < howMany && tries < mostTries; tries++) {
      const spot = { x: roundToDecimetre(random.between(Math.min(...xs), Math.max(...xs))), z: roundToDecimetre(random.between(Math.min(...zs), Math.max(...zs))) };
      const sizeMetres = roundToCentimetre(random.between(kindRule.sizeMetres.min, kindRule.sizeMetres.max));
      const turnDegrees = Math.round(random.between(0, 360));
      if (!isInsidePolygon(spot.x, spot.z, zone.points) || !isInsideMapBox(spot) || isOnABuilding(spot) || isInWater(spot) || isOnARoad(spot)) continue;
      spots.push(spot.x, spot.z, sizeMetres, turnDegrees);
      placed++;
    }
  }
}

// ---------------------------------------------------------------------------
// Raised roads: the few roads that stand on a bank, higher than the ground around them
// ---------------------------------------------------------------------------

const raisedRoads = reality.raisedRoads.map((raised): RaisedRoad => {
  const way = roadWays.find((candidate) => candidate.id === raised.osmWayId);
  if (!way) throw new Error(`roads.json → raised "${raised.name}": OSM way ${raised.osmWayId} is not a road the builder draws`);
  const line = wayPoints(way);
  const lengthMetres = line.slice(0, -1).reduce((sum, point, index) => sum + Math.hypot(line[index + 1].x - point.x, line[index + 1].z - point.z), 0);
  const { climbFromStart, dropBeforeEnd } = raised;
  const dropBeginsAt = lengthMetres - dropBeforeEnd.endsBeforeEndMetres - dropBeforeEnd.lengthMetres;
  if (climbFromStart.beginsAfterMetres + climbFromStart.lengthMetres > dropBeginsAt) throw new Error(`roads.json → raised "${raised.name}": the road is ${lengthMetres.toFixed(0)} m long, too short for its climb and its drop`);
  /** The road's height at a distance from its first point: street level, the climb, the level part, the drop, street level again. */
  const heightAt = (distanceAlong: number) => {
    const shareClimbed = easeInOut((distanceAlong - climbFromStart.beginsAfterMetres) / climbFromStart.lengthMetres);
    const shareDropped = easeInOut((distanceAlong - dropBeginsAt) / dropBeforeEnd.lengthMetres);
    return roundToCentimetre(raised.heightMetres * Math.min(shareClimbed, 1 - shareDropped));
  };
  const centreLine: number[] = [];
  const heightsMetres: number[] = [];
  walkAlong(line, 0, () => rules.raisedRoads.sampleEveryMetres, (point, _direction, distanceAlong) => {
    centreLine.push(roundToDecimetre(point.x), roundToDecimetre(point.z));
    heightsMetres.push(heightAt(distanceAlong));
  });
  // The walk stops short of the road's last point; the line must reach it, at street level.
  const lastPoint = line[line.length - 1];
  centreLine.push(roundToDecimetre(lastPoint.x), roundToDecimetre(lastPoint.z));
  heightsMetres.push(0);
  return {
    name: raised.name,
    centreLine,
    heightsMetres,
    flatHalfWidthMetres: roadTypeOf(way).widthMetres / 2 + rules.raisedRoads.flatBeyondRoadEdgeMetres,
    slopeWidthMetres: rules.raisedRoads.sideSlopeMetres,
  };
});
const raisedGround = new RaisedGround(raisedRoads);
// A bank that ran into water would lift the water's edge with it; nothing in the game can draw that.
for (const area of areas) {
  if (area.kind === 'water' && area.points.some((corner) => raisedGround.heightAt(corner.x, corner.z) > 0)) throw new Error('A raised road\'s bank reaches a pond or lake; shorten the raised part in roads.json → raised, or narrow the slope in generation-rules.json → raisedRoads');
}
for (let wallPoint = 0; nala && wallPoint < nala.walls.length; wallPoint += 6) {
  const isLifted = raisedGround.heightAt(nala.walls[wallPoint], nala.walls[wallPoint + 1]) > 0 || raisedGround.heightAt(nala.walls[wallPoint + 2], nala.walls[wallPoint + 3]) > 0;
  if (isLifted) throw new Error('A raised road\'s bank reaches the nala\'s wall; shorten the raised part in roads.json → raised (dropBeforeEnd), or narrow the slope in generation-rules.json → raisedRoads');
}

// ---------------------------------------------------------------------------
// Road details: speed breakers, sewer covers, potholes and side drains (nalas)
// ---------------------------------------------------------------------------

interface RoadSpot extends WorldPoint {
  headingDegrees: number;
}
const speedBreakers: Array<RoadSpot & { lengthMetres: number; painted: boolean }> = [];
const manholes: RoadSpot[] = [];
const potholes: Array<RoadSpot & { lengthMetres: number; widthMetres: number }> = [];
const drainPieces: Array<RoadSpot & { lengthMetres: number; covered: boolean }> = [];
const dividerPieces: Array<RoadSpot & { lengthMetres: number; widthMetres: number }> = [];

const detailRules = rules.roadDetails;
/** True at junctions and crossings: where the surface of a different road comes close. */
const isNearAnotherRoad = (point: WorldPoint, ownWayId: number) =>
  roadSegmentsNear(point).some(
    (segment) => segment.wayId !== ownWayId && distanceToSegment(point.x, point.z, segment.start, segment.end) < segment.halfWidth + detailRules.keepClearOfOtherRoadsMetres,
  );
const isOpenRoad = (point: WorldPoint) => isInsideMapBox(point) && !isOnABuilding(point) && !isInWater(point);
// Drain pieces must line up end to end, so these are kept to the centimetre, not the usual 10 cm.
/** A spot `sideways` metres to the right of the road's direction (negative = left), rounded the way the map files store it. */
const spotBeside = (point: WorldPoint, direction: WorldPoint, sideways: number): RoadSpot => ({
  x: roundToCentimetre(point.x - direction.z * sideways),
  z: roundToCentimetre(point.z + direction.x * sideways),
  headingDegrees: Math.round((compassHeading(direction) + 360) % 360),
});

for (const way of roadWays) {
  const { kind, widthMetres } = roadTypeOf(way);
  const line = wayPoints(way);
  const halfWidth = widthMetres / 2;
  // Each kind of detail gets its own random numbers, so changing the rule for one doesn't move the others.
  const randomFor = (detail: string) => new SeededRandom(`${detail}:${way.id}`);

  const breakerRule = detailRules.speedBreakers.byRoadKind[kind];
  if (breakerRule && widthMetres >= detailRules.speedBreakers.minRoadWidthMetres) {
    const random = randomFor('speed-breakers');
    const clearOfEnds = detailRules.speedBreakers.keepClearOfRoadEndsMetres;
    const nextGap = () => random.between(breakerRule.gapMetres.min, breakerRule.gapMetres.max);
    // The first one may come anywhere up to a full gap in, so short galis sometimes get one too.
    walkAlong(line, random.between(clearOfEnds, breakerRule.gapMetres.max), nextGap, (point, direction, distanceAlong, totalLength) => {
      const painted = random.next() < breakerRule.paintedShare;
      const breaker = spotBeside(point, direction, 0);
      if (distanceAlong > totalLength - clearOfEnds || !isOpenRoad(breaker) || isNearAnotherRoad(breaker, way.id)) return;
      speedBreakers.push({ ...breaker, lengthMetres: widthMetres, painted });
    });
  }

  const manholeRule = detailRules.manholes.byRoadKind[kind];
  if (manholeRule) {
    const random = randomFor('manholes');
    const clearOfEnds = detailRules.manholes.keepClearOfRoadEndsMetres;
    const nextGap = () => random.between(manholeRule.gapMetres.min, manholeRule.gapMetres.max);
    walkAlong(line, random.between(clearOfEnds, manholeRule.gapMetres.max), nextGap, (point, direction, distanceAlong, totalLength) => {
      const sideways = random.between(-1, 1) * detailRules.manholes.sidewaysShareOfHalfWidth * halfWidth;
      const manhole = spotBeside(point, direction, sideways);
      if (distanceAlong > totalLength - clearOfEnds || !isOpenRoad(manhole)) return;
      manholes.push(manhole);
    });
  }

  const potholeRule = detailRules.potholes.byRoadKind[kind];
  if (potholeRule) {
    const random = randomFor('potholes');
    const { lengthMetres, widthMetres: potholeWidthMetres, sidewaysShareOfHalfWidth, keepClearOfRoadEndsMetres: clearOfEnds } = detailRules.potholes;
    const nextGap = () => random.between(potholeRule.gapMetres.min, potholeRule.gapMetres.max);
    walkAlong(line, random.between(clearOfEnds, potholeRule.gapMetres.max), nextGap, (point, direction, distanceAlong, totalLength) => {
      const sideways = random.between(-1, 1) * sidewaysShareOfHalfWidth * halfWidth;
      const pothole = {
        ...spotBeside(point, direction, sideways),
        // Potholes lie any way round, not along the road.
        headingDegrees: Math.floor(random.between(0, 360)),
        lengthMetres: roundToDecimetre(random.between(lengthMetres.min, lengthMetres.max)),
        widthMetres: roundToDecimetre(random.between(potholeWidthMetres.min, potholeWidthMetres.max)),
      };
      if (distanceAlong > totalLength - clearOfEnds || !isOpenRoad(pothole)) return;
      potholes.push(pothole);
    });
  }

  const drainRules = detailRules.drains;
  if (drainRules.onRoadKinds.includes(kind) && widthMetres >= drainRules.minRoadWidthMetres) {
    const random = randomFor('drains');
    const pieceLength = drainRules.pieceLengthMetres;
    const sides = widthMetres >= drainRules.bothSidesFromRoadWidthMetres ? [1, -1] : [random.next() < 0.5 ? 1 : -1];
    for (const side of sides) {
      let covered = false;
      let piecesLeftInStretch = 0;
      walkAlong(line, pieceLength / 2, () => pieceLength, (point, direction, distanceAlong, totalLength) => {
        if (piecesLeftInStretch-- <= 0) {
          covered = random.next() < drainRules.coveredShare;
          piecesLeftInStretch = pickInt(random, drainRules.piecesPerStretch) - 1;
        }
        const piece = spotBeside(point, direction, side * (halfWidth - drainRules.centreInsetFromRoadEdgeMetres));
        const pieceEnds = [-pieceLength / 2, pieceLength / 2].map((along) => ({ x: piece.x + direction.x * along, z: piece.z + direction.z * along }));
        // A drain stops where another road joins, the way real ones go under the crossing.
        const isBlocked = [piece, ...pieceEnds].some((spot) => !isOpenRoad(spot) || isNearAnotherRoad(spot, way.id));
        if (distanceAlong + pieceLength / 2 > totalLength || isBlocked) return;
        drainPieces.push({ ...piece, lengthMetres: pieceLength, covered });
      });
    }
  }
}

// Dividers: a kerb with a railing, midway between the two carriageways of a highway (data/reality/roads.json → dividers).
const dividerRules = detailRules.dividers;
for (const divider of reality.roadDividers) {
  const [firstWay, secondWay] = divider.betweenOsmWayIds.map((wayId) => {
    const way = roadWays.find((candidate) => candidate.id === wayId);
    if (!way) throw new Error(`roads.json → dividers "${divider.name}": OSM way ${wayId} is not a road the builder draws`);
    return way;
  });
  const secondLine = wayPoints(secondWay);
  const halfWidths = roadTypeOf(firstWay).widthMetres / 2 + roadTypeOf(secondWay).widthMetres / 2;
  /** The point of the second carriageway nearest to a spot. */
  const nearestOnSecondLine = (spot: WorldPoint): WorldPoint => {
    let nearest = secondLine[0];
    let nearestDistance = Infinity;
    for (let index = 0; index < secondLine.length - 1; index++) {
      const start = secondLine[index];
      const end = secondLine[index + 1];
      const lengthSquared = (end.x - start.x) ** 2 + (end.z - start.z) ** 2;
      const share = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((spot.x - start.x) * (end.x - start.x) + (spot.z - start.z) * (end.z - start.z)) / lengthSquared));
      const candidate = { x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share };
      const distance = Math.hypot(candidate.x - spot.x, candidate.z - spot.z);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = candidate;
      }
    }
    return nearest;
  };
  // A road or crossing that goes through the divider: any road other than the two carriageways whose surface reaches this spot.
  const isCrossedHere = (spot: WorldPoint) =>
    roadSegmentsNear(spot).some(
      (segment) =>
        !divider.betweenOsmWayIds.includes(segment.wayId) && distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + dividerRules.openBeyondCrossingMetres,
    );

  // Walking the first carriageway, the divider is the line of spots halfway across to the second.
  let previous: { middle: WorldPoint; gapMetres: number } | null = null;
  walkAlong(wayPoints(firstWay), 0, () => dividerRules.pieceLengthMetres, (point) => {
    const opposite = nearestOnSecondLine(point);
    const apartMetres = Math.hypot(opposite.x - point.x, opposite.z - point.z);
    const current = { middle: { x: (point.x + opposite.x) / 2, z: (point.z + opposite.z) / 2 }, gapMetres: apartMetres - halfWidths };
    const before = previous;
    previous = apartMetres <= dividerRules.furthestApartMetres ? current : null;
    if (!before || !previous) return;
    const lengthMetres = Math.hypot(current.middle.x - before.middle.x, current.middle.z - before.middle.z);
    if (lengthMetres === 0) return;
    const direction = { x: (current.middle.x - before.middle.x) / lengthMetres, z: (current.middle.z - before.middle.z) / lengthMetres };
    const piece = spotBeside({ x: (before.middle.x + current.middle.x) / 2, z: (before.middle.z + current.middle.z) / 2 }, direction, 0);
    if (!isOpenRoad(piece) || [before.middle, piece, current.middle].some(isCrossedHere)) return;
    const widthMetres = Math.max(dividerRules.kerbWidthMetres.min, Math.min(dividerRules.kerbWidthMetres.max, (before.gapMetres + current.gapMetres) / 2));
    dividerPieces.push({ ...piece, lengthMetres: roundToCentimetre(lengthMetres), widthMetres: roundToDecimetre(widthMetres) });
  });
}

// ---------------------------------------------------------------------------
// Cutting into chunks and writing the files
// ---------------------------------------------------------------------------

const chunks = new Map<string, ChunkData>();
function chunkFor(key: string): ChunkData {
  if (!chunks.has(key)) chunks.set(key, {
      key,
      roads: [],
      buildings: [],
      trees: [],
      poles: [],
      wires: [],
      parkedVehicles: [],
      sheds: [],
      roadDetails: { speedBreakers: [], manholes: [], potholes: [], dividers: [], drains: [] },
      fences: {},
      roadsideThings: [],
      stillPeople: [],
    });
  return chunks.get(key)!;
}

for (const building of buildings) {
  const footprintPoints: WorldPoint[] = [];
  for (let index = 0; index < building.footprint.length; index += 2) {
    footprintPoints.push({ x: building.footprint[index], z: building.footprint[index + 1] });
  }
  const centre = centreOf(footprintPoints);
  chunkFor(chunkKeyAt(centre.x, centre.z)).buildings.push(building);
}

for (const pole of poles) {
  chunkFor(chunkKeyAt(pole.x, pole.z)).poles.push(roundToDecimetre(pole.x), roundToDecimetre(pole.z), roundToDecimetre(pole.heightMetres));
}
// A wire belongs to the chunk its middle is in; it may stretch a little into the next one.
for (const { from, to } of wires) {
  const wireNumbers = [from.x, from.y, from.z, to.x, to.y, to.z].map(roundToDecimetre);
  chunkFor(chunkKeyAt((from.x + to.x) / 2, (from.z + to.z) / 2)).wires.push(...wireNumbers);
}
for (const vehicle of parkedVehicles) {
  chunkFor(chunkKeyAt(vehicle.x, vehicle.z)).parkedVehicles.push(vehicle);
}
for (const shed of sheds) {
  chunkFor(chunkKeyAt(shed.x, shed.z)).sheds.push(shed.x, shed.z, shed.headingDegrees, shed.lengthMetres, shed.depthMetres, shed.heightMetres);
}

for (const breaker of speedBreakers) {
  chunkFor(chunkKeyAt(breaker.x, breaker.z)).roadDetails.speedBreakers.push(breaker.x, breaker.z, breaker.headingDegrees, roundToDecimetre(breaker.lengthMetres), breaker.painted ? 1 : 0);
}
for (const manhole of manholes) {
  chunkFor(chunkKeyAt(manhole.x, manhole.z)).roadDetails.manholes.push(manhole.x, manhole.z, manhole.headingDegrees);
}
for (const pothole of potholes) {
  chunkFor(chunkKeyAt(pothole.x, pothole.z)).roadDetails.potholes.push(pothole.x, pothole.z, pothole.headingDegrees, pothole.lengthMetres, pothole.widthMetres);
}
for (const piece of dividerPieces) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.dividers.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.widthMetres);
}
for (const piece of drainPieces) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.drains.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.covered ? 1 : 0);
}

for (const piece of fencePieces) {
  const fencesOfChunk = chunkFor(chunkKeyAt(piece.x, piece.z)).fences;
  (fencesOfChunk[piece.kind] ??= []).push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres);
}
for (const person of stillPeople) {
  chunkFor(chunkKeyAt(person.x, person.z)).stillPeople.push(person);
}
for (const thing of roadsideThings) {
  chunkFor(chunkKeyAt(thing.x, thing.z)).roadsideThings.push(thing);
}

for (const tree of trees) {
  chunkFor(chunkKeyAt(tree.x, tree.z)).trees.push(roundToDecimetre(tree.x), roundToDecimetre(tree.z), roundToDecimetre(tree.heightMetres));
}

// A road is split wherever it crosses into another chunk. Each segment belongs to
// the chunk its middle is in, so no piece of road is ever drawn twice.
for (const way of roadWays) {
  const { kind, widthMetres, widthSource } = roadTypeOf(way);
  const points = wayPoints(way);
  let currentPiece: RoadPiece | null = null;
  let currentKey = '';
  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index];
    const end = points[index + 1];
    const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
    // OSM sends every road that touches the box in full, even the parts far outside it.
    const isInsideMapBox = middle.x >= bounds.minX && middle.x <= bounds.maxX && middle.z >= bounds.minZ && middle.z <= bounds.maxZ;
    if (!isInsideMapBox) {
      currentPiece = null;
      continue;
    }
    const key = chunkKeyAt(middle.x, middle.z);
    if (currentPiece && key === currentKey) {
      currentPiece.points.push(roundToDecimetre(end.x), roundToDecimetre(end.z));
    } else {
      currentPiece = { osmWayId: way.id, kind, widthMetres, widthSource, points: flatten([start, end]) };
      currentKey = key;
      chunkFor(key).roads.push(currentPiece);
    }
  }
}

// The folder itself is kept and only chunk files that are no longer part of the map are removed: deleting the
// whole folder makes a running dev server lose track of it, and it then answers for every map file with a web page.
await mkdir(DATA_FILES.mapOutputFolder, { recursive: true });
for (const fileName of await readdir(DATA_FILES.mapOutputFolder)) {
  // Chunk files are named column_row.json; the folder's other files are written afresh further down.
  const isChunkFile = /^-?\d+_-?\d+\.json$/.test(fileName);
  if (isChunkFile && !chunks.has(fileName.replace('.json', ''))) await rm(`${DATA_FILES.mapOutputFolder}/${fileName}`);
}

for (const chunk of chunks.values()) {
  await writeFile(`${DATA_FILES.mapOutputFolder}/${chunk.key}.json`, JSON.stringify(chunk));
}

const manifest: MapManifest = {
  generatedAt: new Date().toISOString(),
  chunkSizeMetres: mapArea.chunkSizeMetres,
  bounds,
  chunkKeys: [...chunks.keys()].sort(),
  buildingCount: buildings.length,
  areas: areas.map(({ kind, name, points }): Area => ({ kind, name, outline: flatten(points) })),
  waterLines: waterLines.map(({ name, widthMetres, linePoints, isNala }): WaterLine => ({ name, widthMetres, points: flatten(linePoints), isNala })),
  nala,
  raisedRoads,
  groundLitter,
};
await writeFile(`${DATA_FILES.mapOutputFolder}/manifest.json`, JSON.stringify(manifest));

// The walking network: every OSM point on a walkable road inside the map, and the
// stretches of road between neighbouring points. Shared points join roads at junctions.
const pointNumberByNodeId = new Map<number, number>();
const walkingNetwork: WalkingNetwork = { points: [], links: [], linkHalfWidths: [], linkClearHalfWidths: [], linkKinds: [] };

// Every building's outline with the box around it, to find the walls near a stretch of road quickly.
const buildingOutlines = buildings.map((building) => {
  const outline = pointsFromFlat(building.footprint);
  const xs = outline.map((corner) => corner.x);
  const zs = outline.map((corner) => corner.z);
  return { outline, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
});

/**
 * How far the nearest building wall really is from the middle of this stretch of road, at most `halfWidth`.
 * OSM only knows a road's kind, not its width, so a gali can be drawn wider than the gap between its houses;
 * traffic uses this number, so nothing drives where a wall is.
 */
function clearHalfWidthOf(from: WorldPoint, to: WorldPoint, halfWidth: number): number {
  const lengthMetres = Math.hypot(to.x - from.x, to.z - from.z);
  const stepCount = Math.max(1, Math.ceil(lengthMetres / rules.roadClearance.checkEveryMetres));
  const nearbyOutlines = buildingOutlines.filter(
    (building) =>
      building.maxX > Math.min(from.x, to.x) - halfWidth &&
      building.minX < Math.max(from.x, to.x) + halfWidth &&
      building.maxZ > Math.min(from.z, to.z) - halfWidth &&
      building.minZ < Math.max(from.z, to.z) + halfWidth,
  );
  let clearMetres = halfWidth;
  for (let step = 0; step <= stepCount; step++) {
    const x = from.x + ((to.x - from.x) * step) / stepCount;
    const z = from.z + ((to.z - from.z) * step) / stepCount;
    for (const { outline } of nearbyOutlines) {
      if (isInsidePolygon(x, z, outline)) return 0;
      outline.forEach((corner, index) => {
        clearMetres = Math.min(clearMetres, distanceToSegment(x, z, corner, outline[(index + 1) % outline.length]));
      });
    }
  }
  return roundToDecimetre(clearMetres);
}
function pointNumberFor(nodeId: number): number {
  if (!pointNumberByNodeId.has(nodeId)) {
    const position = nodePositions.get(nodeId)!;
    pointNumberByNodeId.set(nodeId, walkingNetwork.points.length / 2);
    walkingNetwork.points.push(roundToDecimetre(position.x), roundToDecimetre(position.z));
  }
  return pointNumberByNodeId.get(nodeId)!;
}
for (const way of roadWays) {
  const { kind, widthMetres } = roadTypeOf(way);
  if (!rules.pedestrianRoadKinds.includes(kind) && !rules.drivableRoadKinds.includes(kind)) continue;
  for (let index = 0; index < way.nodes.length - 1; index++) {
    const from = nodePositions.get(way.nodes[index]);
    const to = nodePositions.get(way.nodes[index + 1]);
    if (!from || !to || !isInsideMapBox(from) || !isInsideMapBox(to)) continue;
    walkingNetwork.links.push(pointNumberFor(way.nodes[index]), pointNumberFor(way.nodes[index + 1]));
    walkingNetwork.linkHalfWidths.push(widthMetres / 2);
    walkingNetwork.linkClearHalfWidths.push(clearHalfWidthOf(from, to, widthMetres / 2));
    walkingNetwork.linkKinds.push(kind);
  }
}
await writeFile(`${DATA_FILES.mapOutputFolder}/walking-network.json`, JSON.stringify(walkingNetwork));

const countOf = (source: Building['source']) => buildings.filter((building) => building.source === source).length;
console.log(`Roads: ${roadWays.length} OSM ways (${reality.roads.length} corrected by hand, ${reality.measuredRoadWidths.length} measured, ${stretchWidthByWayId.size} stretches of changing width, ${reality.measuredRoadPositions.length} points moved to the middle of their gap)`);
console.log(`Road surface painted on the satellite picture: ${reality.paintedRoadStrokes.length} strokes; ${roadsFollowingPaint} roads take their width from it, ${pointsMovedOntoPaint} road points moved onto it`);
console.log(`Widths marked on the satellite picture: ${reality.observedRoadWidthSpots.length} spots (${spotsFarFromEveryRoad} too far from any road to use, ${spotsOnRoadsSetByHand} on roads already set in roads.json)`);
console.log(`Buildings: ${countOf('osm')} from OSM + ${countOf('satellite')} traced from satellite + ${countOf('generated')} generated`);
console.log(`Roadside set by hand: ${fencePieces.length} pieces of fence (${fenceLines.length} fences), ${treesInRows} trees in ${reality.roadside.treeRows.length} rows, ${roadsideThings.length} single things`);
console.log(`People who stay put: ${stillPeople.length - peoplePlacedByHand} shopkeepers sitting out front, ${peoplePlacedByHand} placed by hand`);
console.log(`Real buildings dropped from cleared roads: ${droppedFromClearedRoads}, small ones dropped by zones: ${droppedByZones}, dropped because a bigger real outline covers them: ${droppedAsOverlapping}; corners pulled back out of a neighbour's wall: ${cornersPulledBack}`);
console.log(`Street: ${poles.length} electric poles, ${wires.length} cables, ${parkedVehicles.length} parked vehicles`);
console.log(`Road details: ${speedBreakers.length} speed breakers, ${manholes.length} sewer covers, ${potholes.length} potholes, ${drainPieces.length} drain pieces, ${dividerPieces.length} pieces of divider`);
console.log(`Trees: ${trees.length}${landCover ? '' : ' (no land cover file, so no trees and houses generated everywhere)'}`);
console.log(`Parks and water: ${areas.length} areas, ${waterLines.length} canal lines`);
console.log(`Parking grounds and dump yards: ${sheds.length} sheds, ${Object.values(groundLitter).reduce((sum, spots) => sum + spots.length / 4, 0)} bits of kachra`);
console.log(`Raised roads: ${raisedRoads.map((road) => `${road.name} (${road.centreLine.length / 2} points, up to ${Math.max(...road.heightsMetres)} m)`).join('; ') || 'none'}`);
if (nala) console.log(`Nala: ${nala.centreLine.length / 2} points dug in, ${nala.walls.length / 6} wall pieces, ${Object.values(nala.litter).reduce((sum, spots) => sum + spots.length / 4, 0)} bits of litter`);
console.log(`Walking network: ${walkingNetwork.points.length / 2} points, ${walkingNetwork.links.length / 2} links`);
console.log(`Wrote ${chunks.size} chunks + manifest + walking network to ${DATA_FILES.mapOutputFolder}/`);
