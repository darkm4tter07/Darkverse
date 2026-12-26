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
import { buildingStyles, character, fillIn, generationRules, mapArea, parseDataFile, streetStyles, vehicleModelsOfKind } from '../src/config/worldConfig';
import { terrainSourceSchema } from '../src/schema/realitySchemas';
import type { AreaKind, RoadKind } from '../src/schema/common';
import type { Area, Building, ChunkData, Flyover, Footbridge, MapManifest, Nala, ParkedVehicle, RaisedRoad, Region, RoadPiece, Terrain, WalkingNetwork, WaterLine } from '../src/schema/mapOutputSchemas';
import { circlesCovering } from '../src/player/collision';
import { shopBaysOf } from '../src/world/shopBays';
import { NalaShape } from '../src/world/nalaShape';
import { easeInOut, RaisedGround } from '../src/world/raisedGround';
import { chunkKeyAt, toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { directionOfHeading } from '../src/world/viewAngles';
import { SeededRandom } from '../src/world/seededRandom';
import { osmWayIdOfStretch, stretchWayId } from '../src/world/stretchIds';
import { DATA_FILES, readJson, readReality, roadsSetByHand } from './dataFiles';
import { nameGalis } from './galiNumbers';
import { paintAlongRoad, paintMiddleAt, PaintSheet } from './paintedRoads';
import { acrossOf, moveThatSuitsAll, type MoveAsked } from './roadMoves';
import { centreOf, distanceToSegment, flatten, isInsidePolygon, nearestPointOnSegment, overlapArea, pointsFromFlat, polygonArea, rectangle, roundToDecimetre, segmentsCross } from '../src/world/geometry';
import { closeGaps, isTwisted, trimOffRoads, undoOverlaps, withoutLeftoverCorners, type Plot } from './houseOutlines';

const rules = generationRules;
const reality = await readReality();
const terrainSource = parseDataFile(DATA_FILES.terrain, terrainSourceSchema, await readJson(DATA_FILES.terrain));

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

// Roads OSM has that are not there (data/reality/roads.json → leftOut).
for (const { name, osmWayIds, onlyUpTo } of reality.roadsLeftOut) {
  for (const wayId of osmWayIds) {
    const index = ways.findIndex((way) => way.id === wayId);
    if (index === -1) throw new Error(`roads.json → leftOut "${name}": there is no way ${wayId} in the OSM download`);
    if (!onlyUpTo) {
      ways.splice(index, 1);
      continue;
    }
    const cutSpot = toWorld(onlyUpTo.lat, onlyUpTo.lon);
    const distanceToCut = (nodeId: number) => {
      const position = nodePositions.get(nodeId);
      return position ? Math.hypot(position.x - cutSpot.x, position.z - cutSpot.z) : Infinity;
    };
    const { nodes } = ways[index];
    const cutIndex = nodes.reduce((nearest, nodeId, nodeIndex) => (distanceToCut(nodeId) < distanceToCut(nodes[nearest]) ? nodeIndex : nearest), 0);
    ways[index].nodes = nodes.slice(cutIndex);
  }
}

// Points OSM doesn't have count down from -1.
let nextOwnNodeId = -1;
function addOwnNode(position: WorldPoint): number {
  nodePositions.set(nextOwnNodeId, position);
  return nextOwnNodeId--;
}

/** Where two straight pieces cross, or null when they don't. */
function crossingOf(start: WorldPoint, end: WorldPoint, otherStart: WorldPoint, otherEnd: WorldPoint): WorldPoint | null {
  if (!segmentsCross(start, end, otherStart, otherEnd)) return null;
  const [alongX, alongZ, otherX, otherZ] = [end.x - start.x, end.z - start.z, otherEnd.x - otherStart.x, otherEnd.z - otherStart.z];
  const share = ((otherStart.x - start.x) * otherZ - (otherStart.z - start.z) * otherX) / (alongX * otherZ - alongZ * otherX);
  return { x: start.x + alongX * share, z: start.z + alongZ * share };
}

// Roads OSM doesn't have (data/reality/roads.json → added). Added first of all, so the paint, the houses and the
// people treat them like any other. They share a point with every road that crosses them or stops just short.
for (const added of reality.addedRoads) {
  if (!rules.roadTypes[added.highway]) throw new Error(`roads.json → added "${added.name}": "${added.highway}" is not in generation-rules.json → roadTypes`);
  const line = added.line.map(({ lat, lon }) => toWorld(lat, lon));
  const roadsUsingNode = new Map<number, number>();
  const otherRoads = ways.filter((way) => way.tags?.highway && rules.roadTypes[way.tags.highway]);
  for (const way of otherRoads) for (const nodeId of new Set(way.nodes)) roadsUsingNode.set(nodeId, (roadsUsingNode.get(nodeId) ?? 0) + 1);
  // The points to add between one point of the line and the next.
  const joinsAfter: Array<Array<{ nodeId: number; position: WorldPoint }>> = line.map(() => []);

  for (const way of otherRoads) {
    let crosses = false;
    way.nodes = way.nodes.flatMap((nodeId, index) => {
      const [start, end] = [nodePositions.get(nodeId), nodePositions.get(way.nodes[index + 1])];
      if (!start || !end) return [nodeId];
      const crossings: Array<{ nodeId: number; position: WorldPoint }> = [];
      for (let piece = 0; piece < line.length - 1; piece++) {
        const position = crossingOf(start, end, line[piece], line[piece + 1]);
        if (!position) continue;
        crosses = true;
        const crossing = { nodeId: addOwnNode(position), position };
        joinsAfter[piece].push(crossing);
        crossings.push(crossing);
      }
      const fromStart = ({ position }: { position: WorldPoint }) => Math.hypot(position.x - start.x, position.z - start.z);
      return [nodeId, ...crossings.sort((one, other) => fromStart(one) - fromStart(other)).map((crossing) => crossing.nodeId)];
    });
    if (crosses) {
      // A loose end only a step past the crossing would make the road double back on itself once the paint moves the crossing.
      for (const isLastEnd of [false, true]) {
        const [endNodeId, nextNodeId] = isLastEnd ? [way.nodes[way.nodes.length - 1], way.nodes[way.nodes.length - 2]] : [way.nodes[0], way.nodes[1]];
        const [end, next] = [nodePositions.get(endNodeId), nodePositions.get(nextNodeId)];
        const isLooseTail = nextNodeId < 0 && roadsUsingNode.get(endNodeId) === 1 && end && next && Math.hypot(end.x - next.x, end.z - next.z) < added.joinLaneEndsWithinMetres / 4;
        if (isLooseTail && way.nodes.length > 2) way.nodes = isLastEnd ? way.nodes.slice(0, -1) : way.nodes.slice(1);
      }
      continue;
    }
    // A road that ends where it began has no end to join.
    if (way.nodes[0] === way.nodes[way.nodes.length - 1]) continue;
    for (const isLastEnd of [false, true]) {
      const endNodeId = isLastEnd ? way.nodes[way.nodes.length - 1] : way.nodes[0];
      const end = nodePositions.get(endNodeId);
      if (!end || roadsUsingNode.get(endNodeId) !== 1) continue;
      const spots = line.slice(0, -1).map((start, piece) => ({ piece, position: nearestPointOnSegment(end.x, end.z, start, line[piece + 1]) }));
      const gapTo = ({ position }: { position: WorldPoint }) => Math.hypot(position.x - end.x, position.z - end.z);
      const nearest = spots.reduce((best, spot) => (gapTo(spot) < gapTo(best) ? spot : best));
      if (gapTo(nearest) > added.joinLaneEndsWithinMetres) continue;
      // It ends right on the line already: then the two simply share that point.
      const SAME_SPOT_METRES = 0.05;
      if (gapTo(nearest) < SAME_SPOT_METRES) {
        joinsAfter[nearest.piece].push({ nodeId: endNodeId, position: end });
        continue;
      }
      const meeting = addOwnNode(nearest.position);
      joinsAfter[nearest.piece].push({ nodeId: meeting, position: nearest.position });
      way.nodes = isLastEnd ? [...way.nodes, meeting] : [meeting, ...way.nodes];
    }
  }

  const nodes = line.flatMap((position, index) => {
    const fromHere = ({ position: join }: { position: WorldPoint }) => Math.hypot(join.x - position.x, join.z - position.z);
    return [addOwnNode(position), ...joinsAfter[index].sort((one, other) => fromHere(one) - fromHere(other)).map(({ nodeId }) => nodeId)];
  });
  // The same for its own two ends: a stub just past a junction would send traffic round in the middle of it.
  const joints = new Set(joinsAfter.flat().map(({ nodeId }) => nodeId));
  for (const isLastEnd of [false, true]) {
    const [endNodeId, nextNodeId] = isLastEnd ? [nodes[nodes.length - 1], nodes[nodes.length - 2]] : [nodes[0], nodes[1]];
    const [end, next] = [nodePositions.get(endNodeId)!, nodePositions.get(nextNodeId)!];
    if (nodes.length <= 2 || joints.has(endNodeId) || !joints.has(nextNodeId) || Math.hypot(end.x - next.x, end.z - next.z) >= added.joinLaneEndsWithinMetres / 2) continue;
    if (isLastEnd) nodes.pop();
    else nodes.shift();
  }
  ways.push({ type: 'way', id: added.wayId, nodes, tags: { highway: added.highway } });
  console.log(`Road added: ${added.name}, joined to other roads at ${joinsAfter.flat().length} places`);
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

// OSM draws a gali with a point every 50 m or so, and a real one wanders in between. Where the middle of the paint
// still lies off the line after the moves above, the road gets a point of its own there.
let pointsAddedToFollowPaint = 0;
if (paintSheet.hasPaint) {
  for (const way of ways) {
    if (!isRoad(way) || setByHand.has(way.id)) continue;
    const nodes = nodesOnMap(way);
    const roadLine = nodes.map((nodeId) => nodePositions.get(nodeId)!);
    const readings = paintAlongRoad(paintSheet, roadLine);
    const nodesWithAdded: number[] = [];
    let travelled = 0;
    nodes.forEach((nodeId, index) => {
      nodesWithAdded.push(nodeId);
      const start = roadLine[index];
      const end = roadLine[index + 1];
      if (!end) return;
      const length = Math.hypot(end.x - start.x, end.z - start.z);
      for (const { alongMetres, middleLiesAcrossMetres } of readings) {
        const alongPiece = alongMetres - travelled;
        const { addPointWhenOffMetres, addPointNoNearerThanMetres, furthestMoveMetres } = rules.paintedRoads;
        // Too near a point the road already has, or a move sideways would put a kink in it.
        if (alongPiece < addPointNoNearerThanMetres || alongPiece > length - addPointNoNearerThanMetres) continue;
        if (Math.abs(middleLiesAcrossMetres) < addPointWhenOffMetres || Math.abs(middleLiesAcrossMetres) > furthestMoveMetres) continue;
        const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
        const across = acrossOf(along);
        nodesWithAdded.push(addOwnNode({ x: start.x + along.x * alongPiece + across.x * middleLiesAcrossMetres, z: start.z + along.z * alongPiece + across.z * middleLiesAcrossMetres }));
        pointsAddedToFollowPaint++;
      }
      travelled += length;
    });
    way.nodes = nodesWithAdded;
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
  isEstimated?: boolean;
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
    spotsByWayId.set(way.id, [...(spotsByWayId.get(way.id) ?? []), ...readings.map(({ alongMetres, widthMetres, isEstimated }) => ({ alongMetres, widthMetres, isEstimated }))]);
  }
}

/** A road's width from the spots marked on it, in the same shape the survey writes: one width, or stretches where it changes. */
function widthFromSpots(osmWayId: number, spots: SpotOnRoad[]): (typeof reality.measuredRoadWidths)[number] & { estimatedStretches: Set<number> } {
  const averageWidth = (group: SpotOnRoad[]) => group.reduce((sum, spot) => sum + spot.widthMetres, 0) / group.length;
  // Going along the road, neighbouring spots of about the same width are one stretch.
  const groups: SpotOnRoad[][] = [];
  for (const spot of [...spots].sort((first, second) => first.alongMetres - second.alongMetres)) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && Math.abs(spot.widthMetres - averageWidth(lastGroup)) < rules.paintedRoads.newStretchFromDifferenceMetres) lastGroup.push(spot);
    else groups.push([spot]);
  }
  const stretches = groups.map((group, index) => {
    const groupBefore = groups[index - 1];
    // A new stretch begins midway between the last spot of one width and the first spot of the next.
    const fromMetres = groupBefore ? roundToDecimetre((groupBefore[groupBefore.length - 1].alongMetres + group[0].alongMetres) / 2) : 0;
    return { fromMetres, widthMetres: roundToDecimetre(averageWidth(group)) };
  });
  const estimatedStretches = new Set(groups.flatMap((group, index) => (group.filter((spot) => spot.isEstimated).length > group.length / 2 ? [index] : [])));
  return { osmWayId, widthMetres: stretches[0].widthMetres, samples: spots.length, ...(stretches.length >= 2 ? { stretches } : {}), estimatedStretches };
}

// A road with marked spots uses those; any other road uses what the survey measured for it, if anything.
const observedWayIds = new Set<number>(spotsByWayId.keys());
const widthsFromSpots = [...spotsByWayId].map(([wayId, spots]) => widthFromSpots(wayId, spots));
// The roads (or stretches of one) whose edges could not be seen where they were painted.
const estimatedWayIds = new Set(widthsFromSpots.flatMap(({ osmWayId, estimatedStretches }) => [...estimatedStretches].map((stretch) => stretchWayId(osmWayId, stretch))));
const widthRecords = [
  ...widthsFromSpots,
  ...reality.measuredRoadWidths.filter((measured) => !spotsByWayId.has(measured.osmWayId)),
];
const stretchWidthByWayId = new Map<number, number>();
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
      const cutNodeId = nextOwnNodeId--;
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

for (const zone of reality.zones) if (zone.ground) areas.push({ kind: zone.ground, name: zone.name, points: zone.outline.map(({ lat, lon }) => toWorld(lat, lon)) });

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
/** What roads.json says about a road. A stretch cut off it because its width changes is still the same road; a part split off by hand has an entry of its own. */
const roadCorrectionOf = (way: OsmWay) => roadCorrectionByWayId.get(way.id) ?? roadCorrectionByWayId.get(osmWayIdOfStretch(way.id));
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
  const correction = roadCorrectionOf(way);
  const osmWidth = osmWidthMetres(way);
  const measuredWidth = measuredWidthByWayId.get(way.id);
  const kind = correction?.kind ?? ruleForType.kind;
  if (correction?.widthMetres !== undefined) return { kind, widthMetres: correction.widthMetres, widthSource: 'reality' };
  if (osmWidth !== undefined) return { kind, widthMetres: osmWidth, widthSource: 'osm' };
  if (measuredWidth !== undefined) return { kind, widthMetres: measuredWidth, widthSource: estimatedWayIds.has(way.id) ? 'estimated' : observedWayIds.has(way.id) ? 'observed' : 'measured' };
  return { kind, widthMetres: ruleForType.widthMetres, widthSource: 'rule' };
}

/** How likely a house facing this road has a shop on its ground floor. */
function shopChanceAlong(way: OsmWay): number {
  return roadCorrectionOf(way)?.shopChance ?? rules.shopChanceByRoadKind[roadTypeOf(way).kind];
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

const roadWayById = new Map(roadWays.map((way) => [way.id, way]));

// Roads on pillars (data/reality/roads.json → flyovers). Poles, parked vehicles, drains and the like belong to roads on the ground.
const flyoverByWayId = new Map(reality.flyovers.map((flyover) => [flyover.osmWayId, flyover]));
for (const { name, osmWayId } of reality.flyovers) if (!roadWayById.has(osmWayId)) throw new Error(`roads.json → flyovers "${name}": OSM way ${osmWayId} is not a road the builder draws`);
const roadWaysOnGround = roadWays.filter((way) => !flyoverByWayId.has(way.id));
/** Where a flyover or its ramp runs: a pole would stick through the deck there, and a vehicle parked from the road beside it would block the ramp. */
const isOnFlyoverStrip = (point: WorldPoint) =>
  footbridgeDecks.some((deck) => isUnderOrOnDeck(point, deck, footbridgeRules.keepClearMetres)) || roadSegmentsNear(point).some((segment) => flyoverByWayId.has(segment.wayId) && distanceToSegment(point.x, point.z, segment.start, segment.end) <= segment.halfWidth);
// The buckets above only hold segments within frontWallReachMetres of a road edge; a longer touch reach would miss roads.
if (rules.buildings.touchesRoadWithinMetres > rules.buildings.frontWallReachMetres) {
  throw new Error('generation-rules.json → buildings: touchesRoadWithinMetres must not be more than frontWallReachMetres');
}

/** The roads an outline touches (a corner within reach of the road's edge). */
function roadsTouching(outline: WorldPoint[]): OsmWay[] {
  const touchingWayIds = new Set<number>();
  for (const corner of outline) {
    for (const segment of roadSegmentsNear(corner)) {
      const yardMetres = roadCorrectionOf(roadWayById.get(segment.wayId)!)?.yardMetres ?? 0;
      if (distanceToSegment(corner.x, corner.z, segment.start, segment.end) <= segment.halfWidth + yardMetres + rules.buildings.touchesRoadWithinMetres) touchingWayIds.add(segment.wayId);
    }
  }
  return [...touchingWayIds].map((wayId) => roadWayById.get(wayId)!);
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
  // Vehicles stand on paved ground; that no house does is up to its zone (noGeneratedHouses).
  if (area.kind === 'paved' || area.kind === 'cement') continue;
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
const placedPeopleSpots = (reality.roadside.people ?? []).map(({ at }) => toWorld(at.lat, at.lon));
for (const spot of placedPeopleSpots) taken.takeAlongLine([spot, spot], roadsideRules.keepClearOfPeopleMetres);
for (const fence of fenceLines) taken.takeAlongLine(fence.points, roadsideRules.keepClearOfFencesMetres);
for (const thing of roadsideThingSpots) taken.takeAlongLine([thing.spot, thing.spot], Math.max(thing.look.solidAlongMetres, thing.look.solidAcrossMetres) / 2);

const roundToCentimetre = (value: number) => Math.round(value * 100) / 100;

// Foot-over-bridges (data/reality/roads.json → footbridges) take their ground early too. Decks are cut into short pieces, so a
// long ramp follows the slope of the land; columns stand in pairs beside a deck, never on a road or through a lower deck.
const footbridgeRules = rules.footbridges;
type FootbridgePath = Array<{ lat: number; lon: number; heightMetres: number }>;
function cutFootbridgePath(path: FootbridgePath, widthMetres: number): Pick<Footbridge['decks'][number], 'centreLine' | 'heightsMetres' | 'halfWidthMetres'> {
  const corners = path.map(({ lat, lon, heightMetres }) => ({ ...toWorld(lat, lon), heightMetres }));
  const points = corners.flatMap((corner, index) => {
    const next = corners[index + 1];
    if (!next) return [corner];
    const pieceCount = Math.ceil(Math.hypot(next.x - corner.x, next.z - corner.z) / footbridgeRules.sampleEveryMetres);
    return Array.from({ length: pieceCount }, (_, piece) => {
      const share = piece / pieceCount;
      return { x: corner.x + (next.x - corner.x) * share, z: corner.z + (next.z - corner.z) * share, heightMetres: corner.heightMetres + (next.heightMetres - corner.heightMetres) * share };
    });
  });
  return {
    centreLine: points.flatMap(({ x, z }) => [roundToCentimetre(x), roundToCentimetre(z)]),
    heightsMetres: points.map(({ heightMetres }) => roundToCentimetre(heightMetres)),
    halfWidthMetres: widthMetres / 2,
  };
}
type FootbridgeDeck = Footbridge['decks'][number];
const lineOfDeck = (deck: FootbridgeDeck) => pointsFromFlat(deck.centreLine);
const isUnderOrOnDeck = (spot: WorldPoint, deck: FootbridgeDeck, marginMetres = 0) =>
  lineOfDeck(deck).some((start, index, line) => index + 1 < line.length && distanceToSegment(spot.x, spot.z, start, line[index + 1]) < deck.halfWidthMetres + marginMetres);
const footbridges = reality.footbridges.map((footbridge): Footbridge => {
  const decks = footbridge.decks.map(({ kind, widthMetres, path }) => ({ kind, ...cutFootbridgePath(path, widthMetres) }));
  const roofs = footbridge.roofs.map(({ over, widthMetres, path }) => ({ over, ...cutFootbridgePath(path, widthMetres) }));
  const columns: number[] = [];
  const crossbeams: number[] = [];
  const look = streetStyles.footbridges;
  for (const deck of decks) {
    const line = lineOfDeck(deck);
    const isSpan = deck.kind === 'span';
    const outMetres = deck.halfWidthMetres + look.column.metres / 2;
    const standingRoomMetres = footbridgeRules.columnClearOfRoadsMetres + (isSpan ? look.column.footingMetres : look.column.metres) / 2;
    const isClearOfRoads = (spot: WorldPoint) => roadSegmentsNear(spot).every((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) >= segment.halfWidth + standingRoomMetres);
    const addPair = (point: WorldPoint, direction: WorldPoint, deckMetres: number) => {
      const topMetres = roundToCentimetre(deckMetres - look.deckThicknessMetres);
      const pair = [outMetres, -outMetres].map((sideways) => ({ x: point.x - direction.z * sideways, z: point.z + direction.x * sideways }));
      const standing = pair.filter((spot) => isClearOfRoads(spot) && !decks.some((other) => other !== deck && isUnderOrOnDeck(spot, other)));
      if (standing.length === 0) return;
      for (const spot of standing) columns.push(roundToCentimetre(spot.x), roundToCentimetre(spot.z), topMetres, isSpan ? 1 : 0);
      crossbeams.push(...pair.flatMap((spot) => [roundToCentimetre(spot.x), roundToCentimetre(spot.z)]), topMetres);
    };
    if (isSpan) {
      // One pair in the middle of every gap between the roads underneath.
      const LOOK_EVERY_METRES = 0.5;
      let gap: Array<{ point: WorldPoint; direction: WorldPoint }> = [];
      const closeGap = () => {
        const middle = gap[Math.floor(gap.length / 2)];
        if (middle) addPair(middle.point, middle.direction, deck.heightsMetres[0]);
        gap = [];
      };
      walkAlong(line, 0, () => LOOK_EVERY_METRES, (point, direction) => {
        const isFree = [outMetres, -outMetres].every((sideways) => {
          const spot = { x: point.x - direction.z * sideways, z: point.z + direction.x * sideways };
          return isClearOfRoads(spot) && !decks.some((other) => other !== deck && isUnderOrOnDeck(spot, other));
        });
        if (isFree) gap.push({ point, direction });
        else closeGap();
      });
      closeGap();
      continue;
    }
    walkAlong(line, Math.min(footbridgeRules.columnsEveryMetres, deck.centreLine.length === 4 ? Math.hypot(line[1].x - line[0].x, line[1].z - line[0].z) : Infinity) / 2, () => footbridgeRules.columnsEveryMetres, (point, direction) => {
      const heights = line.slice(1).map((end, index) => {
        const start = line[index];
        const lengthSquared = (end.x - start.x) ** 2 + (end.z - start.z) ** 2;
        const share = Math.max(0, Math.min(1, ((point.x - start.x) * (end.x - start.x) + (point.z - start.z) * (end.z - start.z)) / lengthSquared));
        return { metres: distanceToSegment(point.x, point.z, start, end), deckMetres: deck.heightsMetres[index] + (deck.heightsMetres[index + 1] - deck.heightsMetres[index]) * share };
      });
      const { deckMetres } = heights.reduce((nearest, here) => (here.metres < nearest.metres ? here : nearest));
      if (deckMetres >= footbridgeRules.solidFromMetres * 4) addPair(point, direction, deckMetres);
    });
  }
  return { name: footbridge.name, decks, roofs, columns, crossbeams };
});
const footbridgeDecks = footbridges.flatMap(({ decks }) => decks);
for (const deck of footbridgeDecks) if (deck.kind !== 'span') taken.takeAlongLine(lineOfDeck(deck), deck.halfWidthMetres + footbridgeRules.keepClearMetres);
const footbridgeColumnSpots = footbridges.flatMap(({ columns }) => Array.from({ length: columns.length / 4 }, (_, column) => ({ x: columns[column * 4], z: columns[column * 4 + 1] })));
/** Where the ramps, the stairs or a column of a footbridge stand. Under the span there is room for everything. */
const isInAFootbridge = (spot: WorldPoint) =>
  footbridgeDecks.some((deck) => deck.kind !== 'span' && isUnderOrOnDeck(spot, deck, footbridgeRules.keepClearMetres / 2)) ||
  footbridgeColumnSpots.some((column) => Math.hypot(column.x - spot.x, column.z - spot.z) < footbridgeRules.keepClearMetres);

// Real building outlines. The satellite file already contains the OSM buildings,
// so it replaces them rather than adding to them.
interface RealBuilding {
  id: string;
  source: 'osm' | 'satellite' | 'traced';
  outline: WorldPoint[];
}
const isInsideMapBox = (point: WorldPoint) => point.x >= bounds.minX && point.x <= bounds.maxX && point.z >= bounds.minZ && point.z <= bounds.maxZ;

// Roads marked clearBuildingsStandingOnRoad in data/reality/roads.json.
const clearedRoadSurfaces = roadWays.filter((way) => roadCorrectionOf(way)?.clearBuildingsStandingOnRoad || flyoverByWayId.has(way.id)).map(roadSurfaceRectangles);

const downloadedBuildings: RealBuilding[] = (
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
// Roofs outlined by hand (data/reality/buildings.json → traced) replace the downloaded outline, or are added.
const tracedRoofs = reality.tracedRoofs.map(({ name, buildingId, outline }): RealBuilding => {
  if (!buildingId.startsWith('traced-') && !downloadedBuildings.some((building) => building.id === buildingId)) throw new Error(`buildings.json → traced "${name}": there is no building "${buildingId}" in the downloads`);
  const corners = outline.map(({ lat, lon }) => toWorld(lat, lon));
  return { id: buildingId, source: 'traced', outline: corners.map((corner) => ({ x: roundToDecimetre(corner.x), z: roundToDecimetre(corner.z) })) };
});
const tracedRoofIds = new Set(tracedRoofs.map((roof) => roof.id));
const buildingIdsCorrectedByHand = new Set([...tracedRoofIds, ...reality.buildings.flatMap((correction) => correction.where.buildingIds ?? [])]);
const realBuildingsInBox = [...downloadedBuildings.filter((building) => !tracedRoofIds.has(building.id)), ...tracedRoofs];
// Zones from data/reality/zones.json. Real buildings inside them stay, unless the zone drops the small ones.
const zoneOutlines = reality.zones.map((zone) => ({ ...zone, points: zone.outline.map(({ lat, lon }) => toWorld(lat, lon)) }));
const isInZoneWith = (rule: 'noGeneratedHouses' | 'noTrees', point: WorldPoint) =>
  zoneOutlines.some((zone) => zone[rule] && isInsidePolygon(point.x, point.z, zone.points));

// Blocks from data/reality/blocks.json that are finished: everything in them is known, so nothing may be made up there.
const finishedBlocks = reality.blocks.filter((block) => block.finishedOn !== null).map((block) => ({ name: block.name, points: block.outline.map(({ lat, lon }) => toWorld(lat, lon)) }));
function stopIfInFinishedBlock(houseCentre: WorldPoint): void {
  const block = finishedBlocks.find(({ points }) => isInsidePolygon(houseCentre.x, houseCentre.z, points));
  if (!block) return;
  const { lat, lon } = toLatLon(houseCentre.x, houseCentre.z);
  throw new Error(
    `"${block.name}" is finished (blocks.json), but there is a gap the builder would fill with an invented house at ${lat.toFixed(6)}, ${lon.toFixed(6)}. ` +
      `Add the real house or an empty zone there, or set finishedOn back to null. See it: http://localhost:5173/layout.html#${lat.toFixed(6)},${lon.toFixed(6)},12`,
  );
}

/** True for a real building standing in a zone that leaves out real buildings as small as it is. */
function isDroppedByItsZone(building: RealBuilding): boolean {
  const centre = centreOf(building.outline);
  const footprintArea = polygonArea(building.outline);
  return zoneOutlines.some(
    (zone) => zone.dropRealBuildingsSmallerThanSquareMetres !== undefined && footprintArea < zone.dropRealBuildingsSmallerThanSquareMetres && isInsidePolygon(centre.x, centre.z, zone.points),
  );
}

const realBuildingsOffClearedRoads = realBuildingsInBox.filter((building) => !standsOnClearedRoad(building) && !coversMiddleOfPaintedRoad(building.outline));
const droppedFromClearedRoads = realBuildingsInBox.length - realBuildingsOffClearedRoads.length;
const realBuildingsLeftByZones = realBuildingsOffClearedRoads.filter((building) => !isDroppedByItsZone(building));
const droppedByZones = realBuildingsOffClearedRoads.length - realBuildingsLeftByZones.length;

// Nobody builds on the road: a house drawn over one is cut back to its edge. Too little left over means the outline
// was in the wrong place; it goes, and a made-up house may take the plot.
let trimmedOffRoads = 0;
let droppedByTrimming = 0;
const realBuildingsOffRoads = realBuildingsLeftByZones.flatMap((building) => {
  const LOOK_EVERY_METRES = 3;
  const spotsOnWalls = building.outline.flatMap((corner, index) => {
    const next = building.outline[(index + 1) % building.outline.length];
    const lookCount = Math.ceil(Math.hypot(next.x - corner.x, next.z - corner.z) / LOOK_EVERY_METRES);
    return Array.from({ length: lookCount }, (_, look) => ({ x: corner.x + ((next.x - corner.x) * look) / lookCount, z: corner.z + ((next.z - corner.z) * look) / lookCount }));
  });
  const roadsNear = new Set(spotsOnWalls.flatMap(roadSegmentsNear));
  const outline = trimOffRoads(building.outline, [...roadsNear].filter((segment) => !flyoverByWayId.has(segment.wayId)), rules.gapBetweenRoadAndHouseMetres);
  if (outline === building.outline) return [building];
  const isLeftOver = isTwisted(outline) || polygonArea(outline) < Math.max(rules.trimOffRoads.keepFromSquareMetres, polygonArea(building.outline) * rules.trimOffRoads.keepAtLeastShareOfGround);
  if (isLeftOver && !buildingIdsCorrectedByHand.has(building.id)) {
    droppedByTrimming++;
    return [];
  }
  trimmedOffRoads++;
  return [{ ...building, outline }];
});

// The open data sometimes has the same house twice, or a small outline inside a big one. Drawn as they are,
// the two walls flicker through each other. The bigger outline stays; a smaller one mostly inside it goes.
const overlapRules = rules.realBuildingOverlaps;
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
const realBuildingsBiggestFirst = realBuildingsOffRoads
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
const droppedAsOverlapping = realBuildingsOffRoads.length - keptRealBuildings.length;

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
const realBuildings = realBuildingsOffRoads.flatMap((building) => tidiedRealBuildingById.get(building.id) ?? []);
for (const { name, buildingId } of reality.tracedRoofs) {
  if (!tidiedRealBuildingById.has(buildingId)) throw new Error(`buildings.json → traced "${name}": this roof was left out, because it stands outside the map, on a cleared or painted road, or in a zone that drops small buildings`);
}

/** The road surface of a way as one rectangle per segment (convex, so overlaps can be measured exactly). */
function roadSurfaceRectangles(way: OsmWay): WorldPoint[][] {
  const halfWidth = roadTypeOf(way).widthMetres / 2;
  const points = wayPoints(way);
  const rectangles: WorldPoint[][] = [];
  for (let index = 0; index < points.length - 1; index++) {
    const isRealStretch = points[index].x !== points[index + 1].x || points[index].z !== points[index + 1].z;
    if (isRealStretch) rectangles.push(roadRectangle(points[index], points[index + 1], halfWidth));
  }
  return rectangles;
}

/** True for a real building that a painted road runs right through: somebody saw that road in the picture, so the outline is what is wrong. */
function coversMiddleOfPaintedRoad(outline: WorldPoint[]): boolean {
  const LOOK_EVERY_METRES = 0.5;
  const segments = new Set([centreOf(outline), ...outline].flatMap(roadSegmentsNear));
  for (const { wayId, start, end } of segments) {
    if (!observedWayIds.has(wayId) || estimatedWayIds.has(wayId)) continue;
    const lookCount = Math.ceil(Math.hypot(end.x - start.x, end.z - start.z) / LOOK_EVERY_METRES);
    let coveredMetres = 0;
    for (let look = 0; look < lookCount; look++) {
      const share = (look + 0.5) / lookCount;
      if (isInsidePolygon(start.x + (end.x - start.x) * share, start.z + (end.z - start.z) * share, outline)) coveredMetres += LOOK_EVERY_METRES;
    }
    if (coveredMetres >= rules.clearedRoads.dropWhenCoversMiddleMetres) return true;
  }
  return false;
}

/** True for a real building with enough of its footprint on a road marked clearBuildingsStandingOnRoad, or on a flyover. */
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

/** Whether a house stands on a corner is only known once its neighbours are there, so these are picked after all houses are placed. */
const PARTS_NOT_PICKED_YET = { sideFrontEdge: null, balconyRailing: 'bars', bareBrickSides: false, builtOutFromFloor: null, corridorWalls: [] as number[], hiddenWalls: [] as number[] } satisfies Partial<Building>;

/** House corners are kept to the centimetre: rounded to 10 cm, two houses that share a wall would show a slit between them. */
const flattenFinely = (outline: WorldPoint[]) => outline.flatMap((corner) => [Math.round(corner.x * 100) / 100, Math.round(corner.z * 100) / 100]);

/** Plots along the roads where nobody has built. Filled with rubbish, and some walled, further down. */
const emptyPlots: Array<{ corners: WorldPoint[]; id: string }> = [];

const buildings: Building[] = [];

for (const realBuilding of realBuildings) {
  // Neither OSM nor the satellite outlines say how tall a building is, so looks are still guessed.
  const random = new SeededRandom(realBuilding.id);
  const looks = pickLooks(random, realBuilding.outline);
  buildings.push({
    id: realBuilding.id,
    source: realBuilding.source,
    footprint: flattenFinely(realBuilding.outline),
    ...looks,
    waterTank: pickWaterTank(random, centreOf(realBuilding.outline)),
    shopFront: random.next() < shopChanceForOutline(realBuilding.outline),
    ...pickRooftopAndBalconies(random, realBuilding.outline, frontEdgeTowardsRoad(realBuilding.outline), looks.floors),
    ...PARTS_NOT_PICKED_YET,
    floorsSource: 'guessed',
    looksSource: 'guessed',
    useSource: 'guessed',
  });
}

type PlotPass = 'houses' | 'narrow houses' | 'empty plots';

/** The flyovers and the metro line, from above: nobody builds a house under one, between two of them, or right beside. */
const overheadLines = [
  ...reality.flyovers.map(({ osmWayId }) => ({ line: wayPoints(roadWayById.get(osmWayId)!), halfWidth: roadTypeOf(roadWayById.get(osmWayId)!).widthMetres / 2 })),
  ...reality.viaducts.flatMap(({ osmWayIds, widthMetres }) => ways.filter((way) => osmWayIds.includes(way.id)).map((way) => ({ line: wayPoints(way), halfWidth: widthMetres / 2 }))),
];
const isBesideAFlyover = (spot: WorldPoint) =>
  overheadLines.some(({ line, halfWidth }) => line.some((start, index) => index + 1 < line.length && distanceToSegment(spot.x, spot.z, start, line[index + 1]) < halfWidth + rules.flyovers.noHousesWithinMetres));

/**
 * Walks along one side of a road segment, cutting it into plots. Each plot goes
 * as deep as the free land allows (up to a random limit), so the backs of houses
 * from two neighbouring galis meet in the middle of the block, like they do here.
 */
function fillPlotsAlongSegment(way: OsmWay, segmentIndex: number, start: WorldPoint, end: WorldPoint, side: 1 | -1, pass: PlotPass): void {
  // After the first pass only strips are left between the houses: narrower and shallower plots will do.
  const isLeftoverPass = pass !== 'houses';
  const plots = pass === 'houses' ? rules.plots : { ...rules.plots, ...(pass === 'narrow houses' ? rules.leftoverPlots : rules.emptyPlots.pockets) };
  const segmentLength = Math.hypot(end.x - start.x, end.z - start.z);
  const along = { x: (end.x - start.x) / segmentLength, z: (end.z - start.z) / segmentLength };
  const away = { x: -along.z * side, z: along.x * side };
  const frontEdgeOffset = roadTypeOf(way).widthMetres / 2 + rules.gapBetweenRoadAndHouseMetres + (roadCorrectionOf(way)?.yardMetres ?? 0);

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

  /** How deep a plot can be: back from the road until a road, water or building is in the way, `depthLimit` at most. 0 if that is too shallow. */
  const freeDepthOf = (plotStart: number, frontage: number, depthLimit: number): number => {
    // One grid cell at a time until something is in the way…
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
    return fitPlotDepth(plotStart, frontage, grownDepth);
  };

  /** The widest plot from here on that is free and deep enough, up to the usual width of a house. */
  const widestFreeFrontage = (plotStart: number): number => {
    for (let frontage = Math.min(plots.frontageMetres.max, segmentLength - plotStart); frontage > plots.shortestFrontageMetres; frontage -= sampleStep) {
      if (freeDepthOf(plotStart, frontage, plots.minDepthMetres + sampleStep) > 0) return frontage;
    }
    return plots.shortestFrontageMetres;
  };

  let plotStart = 0;
  while (segmentLength - plotStart >= plots.shortestFrontageMetres) {
    // Nearly everything is built on by now: skip along until at least the smallest plot fits.
    if (isLeftoverPass && fitPlotDepth(plotStart, plots.shortestFrontageMetres, plots.minDepthMetres) === 0) {
      plotStart += rules.leftoverPlots.lookEveryMetres;
      continue;
    }
    const random = new SeededRandom(`plot:${way.id}:${segmentIndex}:${side}:${plotStart.toFixed(1)}`);
    const frontage = isLeftoverPass ? widestFreeFrontage(plotStart) : Math.min(random.between(plots.frontageMetres.min, plots.frontageMetres.max), segmentLength - plotStart);
    const depthLimit = random.between(plots.maxDepthMetres.min, plots.maxDepthMetres.max);

    const depth = freeDepthOf(plotStart, frontage, depthLimit);
    const plotCentre = pointOnPlot(plotStart, frontage / 2, depth / 2);
    const isGoodPlot = depth >= plots.minDepthMetres && isInsideMapBox(plotCentre) && looksBuiltUp(plotCentre.x, plotCentre.z) && !isInZoneWith('noGeneratedHouses', plotCentre) && !isBesideAFlyover(plotCentre);
    if (!isGoodPlot && isLeftoverPass) {
      // Too wide for the strip, or not beside it yet: a little further along.
      plotStart += rules.leftoverPlots.lookEveryMetres;
      continue;
    }
    if (isGoodPlot) {
      stopIfInFinishedBlock(plotCentre);
      const corners = plotCorners(plotStart, frontage, depth);
      taken.takePolygon(corners, CellContents.GeneratedHouse);
      rememberOutline(corners);
      const plotId = `${way.id}-${segmentIndex}-${side}-${plotStart.toFixed(1)}${isLeftoverPass ? '-leftover' : ''}`;
      if (pass === 'empty plots' || (pass === 'houses' && new SeededRandom(`empty-plot:${plotId}`).next() < rules.emptyPlots.share)) {
        emptyPlots.push({ corners, id: plotId });
        plotStart += frontage;
        continue;
      }
      const looks = pickLooks(random, corners);
      const FRONT_EDGE_OF_A_PLOT = 0; // A plot's first two corners are on the road side.
      buildings.push({
        id: `generated-${plotId}`,
        source: 'generated',
        footprint: flatten(corners),
        ...looks,
        waterTank: pickWaterTank(random, pointOnPlot(plotStart, random.between(1, frontage - 1), random.between(1, depth - 1))),
        shopFront: random.next() < shopChanceAlong(way),
        ...pickRooftopAndBalconies(random, corners, FRONT_EDGE_OF_A_PLOT, looks.floors),
        ...PARTS_NOT_PICKED_YET,
        floorsSource: 'guessed',
        looksSource: 'guessed',
        useSource: 'guessed',
      });
    }
    plotStart += frontage;
  }
}

// Wider roads go first so they get the corner plots, like in real life.
const roadsLinedWithHouses = roadWays
  .filter((way) => rules.roadTypes[way.tags!.highway].housesAlongside)
  .sort((first, second) => roadTypeOf(second).widthMetres - roadTypeOf(first).widthMetres || first.id - second.id);

function fillPlotsAlongRoads(pass: PlotPass): void {
  for (const way of roadsLinedWithHouses) {
    const points = wayPoints(way);
    for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex++) {
      for (const side of [1, -1] as const) fillPlotsAlongSegment(way, segmentIndex, points[segmentIndex], points[segmentIndex + 1], side, pass);
    }
  }
}
fillPlotsAlongRoads('houses');

// ---------------------------------------------------------------------------
// Houses side by side share a wall: only a gali, an empty plot or open land leaves a gap
// ---------------------------------------------------------------------------

/** Parks, water, fences and places where nobody builds, looked up once: a house may not grow onto them. */
const closedGround = new TakenGrid();
for (const area of areas) {
  closedGround.takePolygon(area.points);
  if (area.kind === 'water') closedGround.takeAlongLine([...area.points, area.points[0]], rules.canalBankClearanceMetres);
}
for (const waterLine of waterLines) closedGround.takeAlongLine(waterLine.linePoints, waterLine.widthMetres / 2 + rules.canalBankClearanceMetres);
for (const fence of fenceLines) closedGround.takeAlongLine(fence.points, roadsideRules.keepClearOfFencesMetres);
for (const thing of roadsideThingSpots) closedGround.takeAlongLine([thing.spot, thing.spot], Math.max(thing.look.solidAlongMetres, thing.look.solidAcrossMetres) / 2 + roadsideRules.keepClearOfPeopleMetres);
for (const spot of placedPeopleSpots) closedGround.takeAlongLine([spot, spot], roadsideRules.keepClearOfPeopleMetres);
for (const zone of zoneOutlines) if (zone.noGeneratedHouses) closedGround.takePolygon(zone.points);
const isOpenForBuilding = (spot: WorldPoint) =>
  closedGround.isFree(spot.x, spot.z) &&
  roadSegmentsNear(spot).every((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) >= segment.halfWidth + rules.houseWalls.clearOfRoadMetres);
/** Lanes too narrow to have a verge: the houses stand right along them. */
const narrowLanesNear = (spot: WorldPoint) =>
  roadSegmentsNear(spot).filter((segment) => segment.halfWidth * 2 < rules.houseWalls.vergeFromRoadWidthMetres && !flyoverByWayId.has(segment.wayId)).map(({ start, end, halfWidth }) => ({ start, end, halfWidth: halfWidth + rules.gapBetweenRoadAndHouseMetres }));
let wallsMovedOut = 0;
function roadRectangle(start: WorldPoint, end: WorldPoint, halfWidth: number): WorldPoint[] {
  const length = Math.hypot(end.x - start.x, end.z - start.z) || 1;
  const side = { x: (-(end.z - start.z) / length) * halfWidth, z: ((end.x - start.x) / length) * halfWidth };
  return [
    { x: start.x + side.x, z: start.z + side.z },
    { x: end.x + side.x, z: end.z + side.z },
    { x: end.x - side.x, z: end.z - side.z },
    { x: start.x - side.x, z: start.z - side.z },
  ];
}
function moveWallsOut(upToMetres: number): void {
  const builtPlots: Plot[] = buildings.map((building) => ({ outline: pointsFromFlat(building.footprint), mayGrow: !buildingIdsCorrectedByHand.has(building.id), frontEdge: building.frontEdge }));
  const allPlots = [...builtPlots, ...emptyPlots.map(({ corners }): Plot => ({ outline: corners, mayGrow: false, frontEdge: null }))];
  const allPlotsBefore = allPlots.map((plot) => ({ ...plot }));
  wallsMovedOut += closeGaps(allPlots, upToMetres, isOpenForBuilding, narrowLanesNear);
  builtPlots.forEach((plot, index) => {
    if (plot.outline === allPlotsBefore[index].outline) return;
    const roadsNear = [...new Set(plot.outline.flatMap(roadSegmentsNear))].filter((segment) => !flyoverByWayId.has(segment.wayId));
    const isOnRoad = roadsNear.some(({ start, end, halfWidth }) => overlapArea(plot.outline, roadRectangle(start, end, halfWidth)) > rules.houseWalls.mostOverlapSquareMetres);
    if (isOnRoad) Object.assign(plot, allPlotsBefore[index]);
  });
  undoOverlaps(allPlots, allPlotsBefore, rules.houseWalls.mostOverlapSquareMetres);
  outlinesByBucket.clear();
  buildings.forEach((building, index) => {
    building.footprint = flattenFinely(builtPlots[index].outline);
    building.frontEdge = builtPlots[index].frontEdge;
    rememberOutline(pointsFromFlat(building.footprint));
    taken.takePolygon(builtPlots[index].outline);
  });
  for (const { corners } of emptyPlots) rememberOutline(corners);
}
moveWallsOut(rules.houseWalls.closeGapsUpToMetres);
fillPlotsAlongRoads('narrow houses');
moveWallsOut(rules.houseWalls.closeLastGapsUpToMetres);
for (const building of buildings) {
  const tidied = withoutLeftoverCorners(pointsFromFlat(building.footprint), building.frontEdge);
  building.footprint = flattenFinely(tidied.outline);
  building.frontEdge = tidied.frontEdge;
}
// What is still open along a road between the houses is an empty plot.
fillPlotsAlongRoads('empty plots');
// From here on "a house stands here" must not include the empty plots.
outlinesByBucket.clear();
for (const building of buildings) rememberOutline(pointsFromFlat(building.footprint));

// ---------------------------------------------------------------------------
// Corner houses, balcony fronts and bare brick sides
// ---------------------------------------------------------------------------

/** How wide a road each wall of a house looks onto, with nothing built in between; 0 for a wall that faces no road or is too short for a front. */
function roadWidthsFacedBy(outline: WorldPoint[]): number[] {
  const LOOK_EVERY_METRES = 1;
  return outline.map((start, edge) => {
    const end = outline[(edge + 1) % outline.length];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    if (lengthMetres < rules.buildings.balconies.minFrontageMetres) return 0;
    const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
    const sideways = { x: -(end.z - start.z) / lengthMetres, z: (end.x - start.x) / lengthMetres };
    const outward = isInsidePolygon(middle.x + sideways.x * 0.1, middle.z + sideways.z * 0.1, outline) ? { x: -sideways.x, z: -sideways.z } : sideways;
    for (let outMetres = LOOK_EVERY_METRES; outMetres <= rules.buildings.frontWallReachMetres; outMetres += LOOK_EVERY_METRES) {
      const spot = { x: middle.x + outward.x * outMetres, z: middle.z + outward.z * outMetres };
      if ([...outlinesNear([spot])].some((other) => other !== outline && isInsidePolygon(spot.x, spot.z, other))) return 0;
      // A flyover overhead is no street: nobody opens a shop towards its pillars.
      const roadsHere = roadSegmentsNear(spot).filter((segment) => !flyoverByWayId.has(segment.wayId) && distanceToSegment(spot.x, spot.z, segment.start, segment.end) <= segment.halfWidth);
      if (roadsHere.length > 0) return Math.max(...roadsHere.map((segment) => segment.halfWidth * 2));
    }
    return 0;
  });
}

/** True when another house stands right in front of the middle of this wall. */
function isBuiltAgainst(outline: WorldPoint[], edge: number): boolean {
  const RIGHT_IN_FRONT_METRES = 0.5;
  const [start, end] = [outline[edge], outline[(edge + 1) % outline.length]];
  const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
  const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
  return [1, -1].some((side) => {
    const spot = { x: middle.x - ((end.z - start.z) / lengthMetres) * RIGHT_IN_FRONT_METRES * side, z: middle.z + ((end.x - start.x) / lengthMetres) * RIGHT_IN_FRONT_METRES * side };
    return !isInsidePolygon(spot.x, spot.z, outline) && [...outlinesNear([spot])].some((other) => isInsidePolygon(spot.x, spot.z, other));
  });
}

/** Turns a corner house to its widest road, the way shops do here, and finds the wall round the corner if that faces a road too. */
function faceTheWidestRoad(building: Building): void {
  const { widerRoadAtLeastTimes } = rules.buildings.cornerHouses;
  const outline = pointsFromFlat(building.footprint);
  const roadWidths = roadWidthsFacedBy(outline);
  const widestEdge = roadWidths.indexOf(Math.max(...roadWidths));
  if (roadWidths[widestEdge] > roadWidths[building.frontEdge!] * widerRoadAtLeastTimes) building.frontEdge = widestEdge;

  const front = building.frontEdge!;
  const directionOf = (edge: number) => {
    const [start, end] = [outline[edge], outline[(edge + 1) % outline.length]];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    return { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
  };
  const isSquareToFront = (edge: number) => Math.abs(directionOf(front).x * directionOf(edge).x + directionOf(front).z * directionOf(edge).z) < 0.5;
  const roundTheCorner = [(front + 1) % outline.length, (front + outline.length - 1) % outline.length].filter((edge) => roadWidths[edge] > 0 && isSquareToFront(edge));
  building.sideFrontEdge = roundTheCorner.sort((first, second) => roadWidths[second] - roadWidths[first])[0] ?? null;
}

/** The spot on a roof nearest to `wanted` with room for a water tank; null when the roof has none. */
function tankSpotOn(outline: WorldPoint[], wanted: WorldPoint): WorldPoint | null {
  const { radiusMetres } = buildingStyles.waterTank;
  const hasRoom = (spot: WorldPoint) => isInsidePolygon(spot.x, spot.z, outline) && outline.every((start, index) => distanceToSegment(spot.x, spot.z, start, outline[(index + 1) % outline.length]) >= radiusMetres);
  if (hasRoom(wanted)) return wanted;
  const LOOK_EVERY_METRES = 0.5;
  const { minX, maxX, minZ, maxZ } = boundsOf(outline);
  let nearest: WorldPoint | null = null;
  for (let x = minX; x <= maxX; x += LOOK_EVERY_METRES) {
    for (let z = minZ; z <= maxZ; z += LOOK_EVERY_METRES) {
      if (nearest && Math.hypot(x - wanted.x, z - wanted.z) >= Math.hypot(nearest.x - wanted.x, nearest.z - wanted.z)) continue;
      if (hasRoom({ x, z })) nearest = { x: roundToDecimetre(x), z: roundToDecimetre(z) };
    }
  }
  return nearest;
}

for (const building of buildings) {
  // Picked in the middle of the outline, which is not on the roof of a house built round a court.
  if (building.waterTank) {
    const spot = tankSpotOn(pointsFromFlat(building.footprint), building.waterTank);
    building.waterTank = spot && { ...building.waterTank, ...spot };
  }
  const random = new SeededRandom(`parts:${building.id}`);
  if (building.frontEdge !== null) faceTheWidestRoad(building);
  // Closed in by its neighbours: nothing to look out on, so no balcony, shop or trim either.
  if (building.frontEdge !== null && isBuiltAgainst(pointsFromFlat(building.footprint), building.frontEdge)) Object.assign(building, { frontEdge: null, sideFrontEdge: null, balconies: false, laundry: false, shopFront: false });
  if (random.next() < rules.buildings.balconies.blockWallShare && building.balconies) building.balconyRailing = 'block-wall';
  building.bareBrickSides = random.next() < rules.buildings.bareBrickSides.share && building.wallFinish !== 'brick' && building.frontEdge !== null;
  const { share: builtOutShare, fromFloor } = rules.buildings.builtOut;
  if (random.next() < builtOutShare && building.balconyRailing === 'block-wall' && building.floors > fromFloor) building.builtOutFromFloor = fromFloor;

  // Seeded apart from the rest, so a new rule here leaves everything above as it was.
  const looks = new SeededRandom(`looks:${building.id}`);
  const { wallColours, twoColours, cementSides, floorHeightMetres, balconyPanelShare } = rules.buildings;
  if (looks.next() < balconyPanelShare && building.balconies && building.balconyRailing === 'bars') building.balconyRailing = 'panel';
  if (looks.next() < twoColours.share && building.floors > 1) {
    const upper = looks.pickWeighted(wallColours, wallColours.map((option) => option.weight));
    Object.assign(building, { upperWallColour: upper.value, upperWallFinish: upper.finish });
  }
  if (looks.next() < cementSides.share && !building.bareBrickSides && building.wallFinish !== 'brick' && building.frontEdge !== null) building.sideWallColour = looks.pickWeighted(cementSides.colours, cementSides.colours.map((option) => option.weight)).value;
  building.floorHeightMetres = Math.round(looks.between(floorHeightMetres.min, floorHeightMetres.max) * 20) / 20;
}

// ---------------------------------------------------------------------------
// Building corrections from data/reality/buildings.json (applied last, so they win)
// ---------------------------------------------------------------------------

for (const { name, buildingId, outline, corridorWalls } of reality.tracedRoofs) {
  if (!corridorWalls) continue;
  const building = buildings.find((candidate) => candidate.id === buildingId)!;
  if (building.footprint.length !== outline.length * 2) throw new Error(`buildings.json → traced "${name}": a road or a neighbour cut into it, so its corridorWalls no longer fit; move the outline clear of it`);
  building.corridorWalls = corridorWalls;
}
/** The longest wall that looks out within 45° of a compass heading. */
function longestWallFacing(outline: WorldPoint[], headingDegrees: number): number {
  const wanted = directionOfHeading(headingDegrees);
  const middle = centreOf(outline);
  const walls = outline.map((start, edge) => {
    const end = outline[(edge + 1) % outline.length];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    const sideways = { x: (end.z - start.z) / lengthMetres, z: -(end.x - start.x) / lengthMetres };
    // Outwards is away from the middle of the building.
    const outwards = sideways.x * (start.x - middle.x) + sideways.z * (start.z - middle.z) >= 0 ? 1 : -1;
    const isFacingIt = outwards * (sideways.x * wanted.x + sideways.z * wanted.z) > Math.SQRT1_2;
    return { edge, lengthMetres: isFacingIt ? lengthMetres : 0 };
  });
  const longest = walls.reduce((best, wall) => (wall.lengthMetres > best.lengthMetres ? wall : best));
  if (longest.lengthMetres === 0) throw new Error(`buildings.json → frontFacesDegrees ${headingDegrees}: no wall of that building faces this way`);
  return longest.edge;
}
/** How high a house stands and what leads up to it, where somebody has looked. */
const entrancesSetByHand = new Map<string, { plinthMetres?: number; entrance?: Building['entrance'] }>();
for (const correction of reality.buildings) {
  const wantedIds = new Set(correction.where.buildingIds ?? []);
  const facingRoadIds = new Set(correction.where.facingRoadWayIds ?? []);
  let matched = 0;
  for (const building of buildings) {
    const outline: WorldPoint[] = [];
    for (let index = 0; index < building.footprint.length; index += 2) outline.push({ x: building.footprint[index], z: building.footprint[index + 1] });
    // A road cut into stretches (where its width changes) is still the one OSM road the correction names.
    const isWanted = wantedIds.has(building.id) || (facingRoadIds.size > 0 && roadsTouching(outline).some((way) => facingRoadIds.has(way.id) || facingRoadIds.has(osmWayIdOfStretch(way.id))));
    if (!isWanted) continue;
    const { frontFacesDegrees, plinthMetres, entrance, handmadeFronts, ...looksAndUse } = correction.set;
    // Somebody looked at this house: what the builder made up about its colours goes, whether or not they named each part.
    if (looksAndUse.wallColour) Object.assign(building, { upperWallColour: undefined, upperWallFinish: undefined });
    if (looksAndUse.bareBrickSides) building.sideWallColour = undefined;
    Object.assign(building, looksAndUse);
    if (plinthMetres !== undefined || entrance) entrancesSetByHand.set(building.id, { plinthMetres, entrance });
    if (frontFacesDegrees !== undefined) building.frontEdge = longestWallFacing(outline, frontFacesDegrees);
    if (handmadeFronts) building.handmadeFronts = handmadeFronts.map(({ facesDegrees, ...wall }) => ({ edge: longestWallFacing(outline, facesDegrees), ...wall }));
    // A colour comes with its kind of wall: painting a brick house white would leave it brick.
    const finishOf = (colour: string) => rules.buildings.wallColours.find((option) => option.value === colour)?.finish ?? 'plaster';
    if (correction.set.wallColour) building.wallFinish = correction.set.wallFinish ?? finishOf(correction.set.wallColour);
    if (correction.set.upperWallColour) building.upperWallFinish = finishOf(correction.set.upperWallColour);
    const { floors, looks, use } = correction.sources;
    if (floors) building.floorsSource = floors;
    if (looks) building.looksSource = looks;
    if (use) building.useSource = use;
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

const isOnABuilding = (point: WorldPoint) => isInAFootbridge(point) || [...outlinesNear([point])].some((outline) => isInsidePolygon(point.x, point.z, outline));
// "Water" for anything placed on the street (poles, parked vehicles, road details) includes the nala, bank to bank.
const isInWater = (point: WorldPoint) =>
  areas.some((area) => area.kind === 'water' && isInsidePolygon(point.x, point.z, area.points)) || (nalaShape?.isInside(point.x, point.z) ?? false);
const isOnARoad = (point: WorldPoint) => roadSegmentsNear(point).some((segment) => distanceToSegment(point.x, point.z, segment.start, segment.end) <= segment.halfWidth);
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
  // A road that crosses the line goes through the fence, the way a real lane has its opening. One that runs along the fence may come right up to it.
  const isCrossedByRoad = (spot: WorldPoint, fenceDirection: WorldPoint) =>
    roadSegmentsNear(spot).some((segment) => {
      const roadLength = Math.hypot(segment.end.x - segment.start.x, segment.end.z - segment.start.z) || 1;
      const acrossShare = Math.abs(fenceDirection.x * (segment.end.z - segment.start.z) - fenceDirection.z * (segment.end.x - segment.start.x)) / roadLength;
      const RUNS_ALONG_BELOW = 0.2;
      return distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + (acrossShare < RUNS_ALONG_BELOW ? 0 : roadsideRules.fenceOpenBeyondRoadEdgeMetres);
    });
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
      if ([alongAt(0), middle, alongAt(1)].some((spot) => !isInsideMapBox(spot) || isCrossedByRoad(spot, direction) || isInWater(spot))) continue;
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

// Empty plots: some have what is left of a boundary wall, piece by piece, and most are used as a dump.
const plotRules = rules.emptyPlots;
const isAcrossAFront = (spot: WorldPoint) =>
  buildings.some((building) => {
    if (building.frontEdge === null || Math.abs(building.footprint[0] - spot.x) > 60 || Math.abs(building.footprint[1] - spot.z) > 60) return false;
    const outline = pointsFromFlat(building.footprint);
    return distanceToSegment(spot.x, spot.z, outline[building.frontEdge], outline[(building.frontEdge + 1) % outline.length]) < plotRules.walls.clearOfFrontsMetres;
  });
for (const { corners, id } of emptyPlots) {
  const random = new SeededRandom(`plot-wall:${id}`);
  if (random.next() >= plotRules.walls.shareOfPlots) continue;
  corners.forEach((start, index) => {
    const end = corners[(index + 1) % corners.length];
    const runLength = Math.hypot(end.x - start.x, end.z - start.z);
    const direction = { x: (end.x - start.x) / runLength, z: (end.z - start.z) / runLength };
    const pieceCount = Math.max(1, Math.round(runLength / plotRules.walls.pieceLengthMetres));
    for (let piece = 0; piece < pieceCount; piece++) {
      const kind = random.pickWeighted(plotRules.walls.kinds.map((option) => option.value), plotRules.walls.kinds.map((option) => option.weight));
      if (kind === null) continue;
      const middleMetres = ((piece + 0.5) / pieceCount) * runLength;
      const pieceMiddle = { x: start.x + direction.x * middleMetres, z: start.z + direction.z * middleMetres };
      // The neighbour's wall is boundary enough, and nobody walls up a road or somebody's front.
      const besideIt = [0, 0.25, -0.25].map((sideways) => ({ x: pieceMiddle.x - direction.z * sideways, z: pieceMiddle.z + direction.x * sideways }));
      if (besideIt.some((spot) => isOnABuilding(spot)) || isOnARoad(pieceMiddle) || isAcrossAFront(pieceMiddle)) continue;
      fencePieces.push({
        kind,
        x: roundToCentimetre(start.x + direction.x * middleMetres),
        z: roundToCentimetre(start.z + direction.z * middleMetres),
        headingDegrees: roundToDecimetre(compassHeading(direction)),
        lengthMetres: roundToCentimetre(runLength / pieceCount),
      });
    }
  });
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

// ---- People who stay put: those placed by hand, and shopkeepers in their shops ----

const shopkeeperRules = rules.shopkeepers;
const stillPeople: ChunkData['stillPeople'] = (reality.roadside.people ?? []).map((person) => {
  const spot = toWorld(person.at.lat, person.at.lon);
  return { type: person.type, x: roundToDecimetre(spot.x), z: roundToDecimetre(spot.z), headingDegrees: person.headingDegrees, pose: person.pose, upMetres: 0 };
});
const peoplePlacedByHand = stillPeople.length;
/** Shopkeepers stand on the floor of their shop; how high that is over the ground is worked out once the slope of the land is known. */
const shopkeepers: Array<{ building: Building; person: ChunkData['stillPeople'][number] }> = [];
// Someone placed inside a wall shows up in the game as a pair of legs sticking out of it: say so here instead.
for (const person of reality.roadside.people ?? []) {
  const spot = toWorld(person.at.lat, person.at.lon);
  if (isOnABuilding(spot)) console.warn(`roadside.json → people "${person.name}" stands inside a building; move them`);
}
for (const building of buildings) {
  if (!building.shopFront || building.frontEdge === null) continue;
  const random = new SeededRandom(`shopkeeper:${building.id}`);
  if (random.next() >= shopkeeperRules.shareOfShopFronts) continue;
  // Inside one of the open shops, behind the counter or the crates, looking out at the street.
  const shops = shopBaysOf(building);
  const openBays = shops?.isOpen.flatMap((isOpen, bay) => (isOpen ? [bay] : [])) ?? [];
  if (!shops || openBays.length === 0) continue;
  const bay = openBays[pickInt(random, { min: 0, max: openBays.length - 1 })];
  const alongFront = (bay + random.between(shopkeeperRules.alongShopShare.min, shopkeeperRules.alongShopShare.max)) * buildingStyles.bayWidthMetres * shops.stretch;
  const spot = shops.frame.pointAt(alongFront, shopkeeperRules.insideShopMetres);
  const { outward } = shops.frame;
  shopkeepers.push({
    building,
    person: {
      type: random.pickWeighted(shopkeeperRules.types.map((option) => option.value), shopkeeperRules.types.map((option) => option.weight)),
      x: roundToCentimetre(spot.x),
      z: roundToCentimetre(spot.y),
      headingDegrees: Math.round((compassHeading({ x: outward.x, z: outward.z }) + 360) % 360),
      pose: random.next() < shopkeeperRules.sittingShare ? 'sitting' : 'standing',
      upMetres: 0,
    },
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
const floorHeightOf = (building: Building) => building.floorHeightMetres ?? floorHeight;
const frontWalls = buildings
  .filter((building) => building.frontEdge !== null)
  .map((building) => {
    const outline = pointsFromFlat(building.footprint);
    const start = outline[building.frontEdge!];
    const end = outline[(building.frontEdge! + 1) % outline.length];
    // Cables come in just above the ground floor, or under the roof of a one-storey house.
    const attachHeight = Math.min(building.floors * floorHeightOf(building) - 0.5, floorHeightOf(building) + 1.2);
    return { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2, attachHeight };
  });

const poleRules = rules.poles;
/** The ground under every balcony, by where it is. */
const balconyWallsByBucket = new Map<string, Array<{ start: WorldPoint; end: WorldPoint }>>();
for (const building of buildings) {
  if (!building.balconies || building.floors < 2) continue;
  const outline = pointsFromFlat(building.footprint);
  for (const edge of [building.frontEdge, building.balconyRailing === 'block-wall' ? building.sideFrontEdge : null]) {
    if (edge === null) continue;
    const wall = { start: outline[edge], end: outline[(edge + 1) % outline.length] };
    for (const key of bucketKeysFor([wall.start, wall.end])) balconyWallsByBucket.set(key, [...(balconyWallsByBucket.get(key) ?? []), wall]);
  }
}
const isUnderABalcony = (spot: WorldPoint) =>
  bucketKeysFor([spot]).some((key) => balconyWallsByBucket.get(key)?.some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < buildingStyles.balcony.depthMetres + poleRules.clearOfBalconiesMetres));
/** The front walls with a stone step and bench before them. */
const stoneSlabWalls = buildings
  .filter((building) => building.stoneSlabs && building.frontEdge !== null)
  .map((building) => {
    const outline = pointsFromFlat(building.footprint);
    return { start: outline[building.frontEdge!], end: outline[(building.frontEdge! + 1) % outline.length] };
  });
const isInStoneSlabs = (spot: WorldPoint) =>
  stoneSlabWalls.some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < buildingStyles.oldHouses.stoneSlabs.outMetres + streetStyles.poles.radiusMetres.bottom);
/** Paved and cement ground: vehicles drive and stand there, so no pole does. */
const isOnHardGround = (spot: WorldPoint) => areas.some((area) => (area.kind === 'paved' || area.kind === 'cement') && isInsidePolygon(spot.x, spot.z, area.points));
for (const way of roadWaysOnGround) {
  const { kind, widthMetres } = roadTypeOf(way);
  if (!(poleRules.onRoadKinds.includes(kind) || roadCorrectionOf(way)?.withPoles) || widthMetres < poleRules.minRoadWidthMetres) continue;
  const random = new SeededRandom(`poles:${way.id}`);
  // Poles run along one side of a gali, not both.
  const pickedSide = random.next() < 0.5 ? 1 : -1;
  const polesHere = roadCorrectionOf(way)?.poles;
  const side = polesHere ? (polesHere.on === 'right' ? 1 : -1) : pickedSide;
  const edgeOffset = widthMetres / 2 + (polesHere?.pastRoadEdgeMetres ?? poleRules.pastRoadEdgeMetres);
  let previousPole: (WorldPoint & { heightMetres: number }) | null = null;

  walkAlong(wayPoints(way), random.between(0, poleRules.spacingMetres.min), () => random.between(poleRules.spacingMetres.min, poleRules.spacingMetres.max), (point, direction) => {
    // Rounded the way the map files store it, so the checks below test exactly what gets saved.
    const heightMetres = random.between(poleRules.heightMetres.min, poleRules.heightMetres.max);
    // Beside the road, never on it: at a crossing the pole moves along to the nearest spot that is clear of the other road too.
    const spots = poleRules.lookAlongMetres.map((alongMetres) => ({
      x: roundToCentimetre(point.x + direction.x * alongMetres - direction.z * side * edgeOffset),
      z: roundToCentimetre(point.z + direction.z * alongMetres + direction.x * side * edgeOffset),
      heightMetres,
    }));
    const freeSpots = spots.filter((spot) => isInsideMapBox(spot) && !isOnARoad(spot) && !isOnABuilding(spot) && !isInWater(spot) && !isOnFlyoverStrip(spot) && !isOnHardGround(spot));
    // Better a few metres further along than straight up through somebody's balcony.
    const pole = freeSpots.find((spot) => !isUnderABalcony(spot) && !isInStoneSlabs(spot)) ?? freeSpots.find((spot) => !isUnderABalcony(spot)) ?? freeSpots[0];
    if (!pole) {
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
for (const way of roadWaysOnGround) {
  const { kind, widthMetres } = roadTypeOf(way);
  const correction = roadCorrectionOf(way);
  // A road with its own list of vehicles has some parked on it even where its kind has none.
  const parkingHere = correction?.parkedVehicleTypes && correction.parkedVehicleGapMetres ? { gapMetres: correction.parkedVehicleGapMetres, types: correction.parkedVehicleTypes } : parking.byRoadKind[kind];
  if (!parkingHere) continue;
  const allowedKinds =
    widthMetres < parking.twoWheelersOnlyBelowRoadWidthMetres ? parkingHere.types.filter((option) => modelsOfKind(option.value).every(([, model]) => model.twoWheeler)) : parkingHere.types;
  if (allowedKinds.length === 0) continue;
  const random = new SeededRandom(`parking:${way.id}`);
  let vehicleNumberOnRoad = 0;

  const gapMetres = correction?.parkedVehicleGapMetres ?? parkingHere.gapMetres;
  // Right of someone travelling along the road is side 1.
  const onlySide = correction?.parkedVehiclesOn && (correction.parkedVehiclesOn === 'right' ? 1 : -1);
  walkAlong(wayPoints(way), parking.keepClearOfRoadEndsMetres, () => random.between(gapMetres.min, gapMetres.max), (point, direction, distanceAlong, totalLength) => {
    if (distanceAlong > totalLength - parking.keepClearOfRoadEndsMetres) return;
    const { type, model } = pickParkedModel(random, allowedKinds);
    const pickedSide = random.next() < 0.5 ? 1 : -1;
    const side = onlySide ?? pickedSide;
    const offset = widthMetres / 2 - model.widthMetres / 2 - parking.insetFromRoadEdgeMetres;
    if (offset <= 0) return;
    // Rounded the way the map files store it, so the checks below test exactly what gets saved.
    const centre = { x: roundToDecimetre(point.x - direction.z * side * offset), z: roundToDecimetre(point.z + direction.x * side * offset) };

    // All of the vehicle must be parked on open road.
    if ([centre, ...parkedVehicleCorners(centre, direction, model)].some((spot) => !isInsideMapBox(spot) || isOnABuilding(spot) || isInWater(spot) || isOnFlyoverStrip(spot))) return;
    if (isTakenByPeopleOrThings(centre)) return;
    // Not across the mouth of another road, and not in a vehicle parked from that one.
    const isOnAnotherRoad = [centre, ...parkedVehicleCorners(centre, direction, model)].some((spot) =>
      roadSegmentsNear(spot).some((segment) => osmWayIdOfStretch(segment.wayId) !== osmWayIdOfStretch(way.id) && distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth),
    );
    if (isOnAnotherRoad) return;
    if (parkedVehicles.some((other) => Math.hypot(other.x - centre.x, other.z - centre.z) < (model.lengthMetres + streetStyles.vehicles[other.type].lengthMetres) / 2)) return;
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
        // Stable as long as the zone's name, its outline and the parking rules don't change: a saved game knows a taken vehicle by it.
        id: `parked-ground-${zone.name}-${vehicleNumberInZone++}`,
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

/** Does a heap or slab people can't walk through touch a parked vehicle? The heap bulges out further than its size (street-styles.json → lumpUnevenness). */
const isSolidOnAVehicle = (kind: string, spot: WorldPoint, sizeMetres: number): boolean => {
  const { solid, lumpUnevenness } = streetStyles.nala.litter;
  if (!solid.kinds.includes(kind)) return false;
  const heapReachMetres = (sizeMetres / 2) * (1 + lumpUnevenness);
  return parkedVehicles.some((vehicle) => {
    const { lengthMetres, widthMetres } = streetStyles.vehicles[vehicle.type];
    const along = directionOfHeading(vehicle.headingDegrees);
    const [front, back] = [lengthMetres / 2, -lengthMetres / 2].map((metres) => ({ x: vehicle.x + along.x * metres, z: vehicle.z + along.z * metres }));
    return distanceToSegment(spot.x, spot.z, front, back) < heapReachMetres + widthMetres / 2;
  });
};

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
      if (!isInsidePolygon(spot.x, spot.z, zone.points) || !isInsideMapBox(spot) || isOnABuilding(spot) || isInWater(spot) || isOnARoad(spot) || isSolidOnAVehicle(kind, spot, sizeMetres)) continue;
      spots.push(spot.x, spot.z, sizeMetres, turnDegrees);
      placed++;
    }
  }
}

// ---------------------------------------------------------------------------
// Street mess: rubble, broken bricks and slabs lying beside the roads
// ---------------------------------------------------------------------------

const streetMess: Array<WorldPoint & { kind: string; sizeMetres: number; turnDegrees: number }> = [];
{
  const { roadKinds, byRoadWidth, pastRoadEdgeMetres, kinds, bits } = rules.streetMess;
  for (const kind of [...kinds.map((option) => option.value), bits.kind]) {
    if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`generation-rules.json → streetMess has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
  }
  const { solidWidthMetres } = streetStyles.stillPeople;
  /** Puts one thing down if there is room: at the edge of its own road or past it, clear of every other road, and not in a house, in water, or under somebody. */
  const dropIfRoom = (random: SeededRandom, kind: string, spot: WorldPoint, sizes: { min: number; max: number }, ownWayId: number): number | null => {
    const sizeMetres = roundToCentimetre(random.between(sizes.min, sizes.max));
    const turnDegrees = Math.round(random.between(0, 360));
    // A heap may lean on a wall a little, but not reach into the room behind it.
    const LEANS_ON_WALLS_SHARE = 0.35;
    const rim = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => ({ x: spot.x + x * sizeMetres * LEANS_ON_WALLS_SHARE, z: spot.z + z * sizeMetres * LEANS_ON_WALLS_SHARE }));
    const isClearOfRoads = roadSegmentsNear(spot).every(
      (segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) >= segment.halfWidth + (segment.wayId === ownWayId ? pastRoadEdgeMetres.min : sizeMetres / 2),
    );
    const isUnderSomebody =
      stillPeople.some((person) => Math.hypot(person.x - spot.x, person.z - spot.z) < (sizeMetres + solidWidthMetres) / 2) ||
      parkedVehicles.some((vehicle) => Math.hypot(vehicle.x - spot.x, vehicle.z - spot.z) < (sizeMetres + streetStyles.vehicles[vehicle.type].lengthMetres) / 2);
    if (!isInsideMapBox(spot) || !isClearOfRoads || [spot, ...rim].some(isOnABuilding) || isInWater(spot) || isOnFlyoverStrip(spot) || isUnderSomebody) return null;
    streetMess.push({ kind, x: roundToDecimetre(spot.x), z: roundToDecimetre(spot.z), sizeMetres, turnDegrees });
    return sizeMetres;
  };
  for (const way of roadWaysOnGround) {
    const { kind: roadKindHere, widthMetres } = roadTypeOf(way);
    const rule = byRoadWidth.filter((step) => step.fromWidthMetres <= widthMetres).at(-1)!;
    if (!roadKinds.includes(roadKindHere) || rule.perHundredMetres === 0) continue;
    const random = new SeededRandom(`street-mess:${way.id}`);
    const gapMetres = 100 / rule.perHundredMetres;
    walkAlong(wayPoints(way), random.between(0, gapMetres), () => gapMetres * random.between(0.4, 1.6), (point, direction) => {
      const side = random.next() < 0.5 ? 1 : -1;
      const sideways = side * (widthMetres / 2 + random.between(pastRoadEdgeMetres.min, pastRoadEdgeMetres.max));
      const spot = { x: point.x - direction.z * sideways, z: point.z + direction.x * sideways };
      const kind = random.pickWeighted(kinds.map((option) => option.value), kinds.map((option) => option.weight));
      const heapMetres = dropIfRoom(random, kind, spot, rule.sizeMetres, way.id);
      if (heapMetres === null || kind !== bits.onKind) return;
      for (let bitsLeft = pickInt(random, bits.count); bitsLeft > 0; bitsLeft--) {
        const angle = random.between(0, Math.PI * 2);
        const outMetres = heapMetres * bits.withinHeapSizes * Math.sqrt(random.next());
        dropIfRoom(random, bits.kind, { x: spot.x + Math.cos(angle) * outMetres, z: spot.z + Math.sin(angle) * outMetres }, bits.sizeMetres, way.id);
      }
    });
  }
}

for (const { roadKinds, minRoadWidthMetres, kinds } of rules.streetMess.garbage) {
  for (const kind of Object.keys(kinds)) if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`generation-rules.json → streetMess → garbage has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
  for (const way of roadWaysOnGround) {
    const { kind: roadKindHere, widthMetres } = roadTypeOf(way);
    if (!roadKinds.includes(roadKindHere) || widthMetres < minRoadWidthMetres) continue;
    for (const [kind, { perHundredMetres, sizeMetres, acrossShare }] of Object.entries(kinds)) {
      const random = new SeededRandom(`garbage:${way.id}:${kind}`);
      const gapMetres = 100 / perHundredMetres;
      walkAlong(wayPoints(way), random.between(0, gapMetres), () => gapMetres * random.between(0.2, 1.8), (point, direction) => {
        const sideways = (random.next() < 0.5 ? 1 : -1) * (widthMetres / 2) * random.between(acrossShare.min, acrossShare.max);
        const spot = { x: roundToDecimetre(point.x - direction.z * sideways), z: roundToDecimetre(point.z + direction.x * sideways) };
        const isOnAnotherRoad = roadSegmentsNear(spot).some((segment) => segment.wayId !== way.id && distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth);
        if (!isInsideMapBox(spot) || isOnAnotherRoad || isOnABuilding(spot) || isInWater(spot)) return;
        streetMess.push({ kind, ...spot, sizeMetres: roundToCentimetre(random.between(sizeMetres.min, sizeMetres.max)), turnDegrees: Math.round(random.between(0, 360)) });
      });
    }
  }
}

for (const { corners, id } of emptyPlots) {
  const random = new SeededRandom(`plot-dump:${id}`);
  if (random.next() >= plotRules.dump.shareOfPlots) continue;
  for (const [kind, { perHundredSquareMetres, sizeMetres }] of Object.entries(plotRules.dump.kinds)) {
    if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`generation-rules.json → emptyPlots has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
    for (let left = Math.round((perHundredSquareMetres * polygonArea(corners)) / 100); left > 0; left--) {
      // Anywhere on the plot: so far along its front, and so far back.
      const [across, back] = [random.between(0.08, 0.92), random.between(0.08, 0.92)];
      const onFront = { x: corners[0].x + (corners[1].x - corners[0].x) * across, z: corners[0].z + (corners[1].z - corners[0].z) * across };
      const onBack = { x: corners[3].x + (corners[2].x - corners[3].x) * across, z: corners[3].z + (corners[2].z - corners[3].z) * across };
      streetMess.push({
        kind,
        x: roundToDecimetre(onFront.x + (onBack.x - onFront.x) * back),
        z: roundToDecimetre(onFront.z + (onBack.z - onFront.z) * back),
        sizeMetres: roundToCentimetre(random.between(sizeMetres.min, sizeMetres.max)),
        turnDegrees: Math.round(random.between(0, 360)),
      });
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

{
  const { share, heightMetres, rampMetres, levelAtLeastShare, flatBeyondRoadEdgeMetres, sideSlopeMetres } = rules.raisedRoads.galis;
  const raisedByHand = new Set(reality.raisedRoads.map((raised) => raised.osmWayId));
  for (const way of roadWaysOnGround) {
    const { kind, widthMetres } = roadTypeOf(way);
    const random = new SeededRandom(`raised-gali:${way.id}`);
    if (kind !== 'gali' || raisedByHand.has(way.id) || random.next() >= share) continue;
    const topMetres = random.between(heightMetres.min, heightMetres.max);
    const centreLine: number[] = [];
    const heightsMetres: number[] = [];
    const addPoint = (point: WorldPoint) => {
      // Down to the level of every other road where it meets one, and up again after it.
      const toOtherRoadMetres = Math.min(
        ...roadSegmentsNear(point).filter((segment) => segment.wayId !== way.id).map((segment) => distanceToSegment(point.x, point.z, segment.start, segment.end) - segment.halfWidth),
        rampMetres * 2,
      );
      centreLine.push(roundToDecimetre(point.x), roundToDecimetre(point.z));
      heightsMetres.push(roundToCentimetre(topMetres * easeInOut((toOtherRoadMetres - flatBeyondRoadEdgeMetres) / rampMetres)));
    };
    const line = wayPoints(way);
    walkAlong(line, 0, () => rules.raisedRoads.sampleEveryMetres, addPoint);
    addPoint(line[line.length - 1]);
    const levelShare = heightsMetres.filter((height) => height > topMetres * 0.9).length / heightsMetres.length;
    if (levelShare < levelAtLeastShare || !line.every(isInsideMapBox)) continue;
    raisedRoads.push({ name: `gali ${way.id}`, centreLine, heightsMetres, flatHalfWidthMetres: widthMetres / 2 + flatBeyondRoadEdgeMetres, slopeWidthMetres: sideSlopeMetres });
  }
}

// ---------------------------------------------------------------------------
// The slope of the land, from radar heights that include the houses (data/sources/terrain/)
// ---------------------------------------------------------------------------

/** An estimate of how high the streets lie, on a net over the map, measured from street level where the player starts. */
function estimateTerrain(): Terrain {
  const { squareMetres, lowestShare, smoothOverMetres, netEveryMetres: stepMetres, beyondMapMetres } = rules.terrain;
  const west = bounds.minX - beyondMapMetres;
  const north = bounds.minZ - beyondMapMetres;
  const columns = Math.ceil((bounds.maxX - bounds.minX + beyondMapMetres * 2) / stepMetres) + 1;
  const rows = Math.ceil((bounds.maxZ - bounds.minZ + beyondMapMetres * 2) / stepMetres) + 1;
  const measured = terrainSource.heightsMetres.map((heightMetres, index) => {
    const lat = terrainSource.north - (Math.floor(index / terrainSource.columns) + 0.5) * terrainSource.degreesPerRow;
    const lon = terrainSource.west + ((index % terrainSource.columns) + 0.5) * terrainSource.degreesPerColumn;
    return { ...toWorld(lat, lon), heightMetres };
  });
  const netPoints = Array.from({ length: columns * rows }, (_, index) => ({ x: west + (index % columns) * stepMetres, z: north + Math.floor(index / columns) * stepMetres }));
  // The low end of the heights around each point: the streets between the houses. Past the edge of the data there may be none.
  const streetHeights = netPoints.map(({ x, z }) => {
    const around = measured.filter((spot) => Math.abs(spot.x - x) <= squareMetres / 2 && Math.abs(spot.z - z) <= squareMetres / 2).map((spot) => spot.heightMetres);
    return around.length > 0 ? around.sort((one, other) => one - other)[Math.floor(around.length * lowestShare)] : null;
  });
  const blended = netPoints.map((point) => {
    let sum = 0;
    let weights = 0;
    netPoints.forEach((other, index) => {
      const heightMetres = streetHeights[index];
      if (heightMetres === null) return;
      const weight = Math.exp(-((other.x - point.x) ** 2 + (other.z - point.z) ** 2) / (2 * smoothOverMetres ** 2));
      sum += heightMetres * weight;
      weights += weight;
    });
    return sum / weights;
  });
  const start = toWorld(character.spawn.lat, character.spawn.lon);
  const asMeasured: Terrain = { west, north, stepMetres, columns, rows, heightsMetres: blended };
  const startMetres = new RaisedGround(asMeasured, [], []).heightAt(start.x, start.z);
  return { ...asMeasured, heightsMetres: blended.map((heightMetres) => roundToCentimetre(heightMetres - startMetres)) };
}
const terrain = estimateTerrain();

// ---------------------------------------------------------------------------
// Flyovers: roads on pillars, with ramps where they come down
// ---------------------------------------------------------------------------

const flyoverRules = rules.flyovers;
/** The low, closed-in part of a ramp is a wall to whoever is on the ground. */
const rampWallPieces: Array<WorldPoint & { headingDegrees: number; lengthMetres: number }> = [];

const flyovers = reality.flyovers.map((flyover): Flyover => {
  const way = roadWayById.get(flyover.osmWayId)!;
  const line = wayPoints(way);
  const halfWidthMetres = roadTypeOf(way).widthMetres / 2;
  const lengthMetres = line.slice(0, -1).reduce((sum, point, index) => sum + Math.hypot(line[index + 1].x - point.x, line[index + 1].z - point.z), 0);
  if (flyover.rampUpMetres + flyover.rampDownMetres > lengthMetres) throw new Error(`roads.json → flyovers "${flyover.name}": the road is ${lengthMetres.toFixed(0)} m long, too short for its ramps`);
  const heightAlong = (distanceAlong: number) => {
    const shareUp = flyover.rampUpMetres === 0 ? 1 : easeInOut(distanceAlong / flyover.rampUpMetres);
    const shareDown = flyover.rampDownMetres === 0 ? 1 : easeInOut((lengthMetres - distanceAlong) / flyover.rampDownMetres);
    return roundToCentimetre(flyover.heightMetres * Math.min(shareUp, shareDown));
  };

  const centreLine: number[] = [];
  const heightsMetres: number[] = [];
  const addPoint = (point: WorldPoint, distanceAlong: number) => {
    centreLine.push(roundToDecimetre(point.x), roundToDecimetre(point.z));
    heightsMetres.push(heightAlong(distanceAlong));
  };
  walkAlong(line, 0, () => flyoverRules.sampleEveryMetres, (point, direction, distanceAlong) => {
    addPoint(point, distanceAlong);
    const aboveGround = heightAlong(distanceAlong);
    // Lower than a kerb it is only the foot of the ramp, which anyone may cross.
    if (aboveGround < flyoverRules.wallFromMetres || aboveGround >= flyoverRules.solidBelowMetres) return;
    for (const side of [1, -1]) {
      rampWallPieces.push({
        x: roundToDecimetre(point.x - direction.z * side * halfWidthMetres),
        z: roundToDecimetre(point.z + direction.x * side * halfWidthMetres),
        headingDegrees: Math.round(compassHeading(direction)),
        lengthMetres: flyoverRules.sampleEveryMetres,
      });
    }
  });
  addPoint(line[line.length - 1], lengthMetres);

  const pillars: number[] = [];
  walkAlong(line, flyoverRules.pillarsEveryMetres / 2, () => flyoverRules.pillarsEveryMetres, (point, direction, distanceAlong) => {
    if (heightAlong(distanceAlong) < flyoverRules.solidBelowMetres) return;
    // Roads pass underneath: a pillar in the middle of one would block it.
    const isOnRoadBelow = roadSegmentsNear(point).some(
      (segment) => !flyoverByWayId.has(segment.wayId) && distanceToSegment(point.x, point.z, segment.start, segment.end) < segment.halfWidth + flyoverRules.pillarClearOfRoadsMetres,
    );
    if (!isOnRoadBelow) pillars.push(roundToDecimetre(point.x), roundToDecimetre(point.z), Math.round(compassHeading(direction)));
  });
  return { name: flyover.name, centreLine, heightsMetres, halfWidthMetres, pillars };
});

// The foot of a footbridge's ramp may stand on the bank of a raised road: that run then ends at the bank's height, not under it.
const banksOnly = new RaisedGround(terrain, raisedRoads, []);
for (const deck of footbridgeDecks) {
  const line = lineOfDeck(deck);
  const foot = deck.heightsMetres.indexOf(0);
  if (foot === -1) continue;
  const bankMetres = banksOnly.bankHeightAt(line[foot].x, line[foot].z);
  const highestMetres = Math.max(...deck.heightsMetres);
  deck.heightsMetres = deck.heightsMetres.map((heightMetres) => roundToCentimetre(bankMetres + (heightMetres * (highestMetres - bankMetres)) / highestMetres));
}
const raisedGround = new RaisedGround(terrain, raisedRoads, [...flyovers, ...footbridgeDecks]);

/** Railway viaducts: where two tracks share one, it runs down the middle between them. Drawn a little past the edge of the map. */
const viaducts = reality.viaducts.map((viaduct): Flyover => {
  const BEYOND_MAP_METRES = 300;
  const isNearMap = ({ x, z }: WorldPoint) => x > bounds.minX - BEYOND_MAP_METRES && x < bounds.maxX + BEYOND_MAP_METRES && z > bounds.minZ - BEYOND_MAP_METRES && z < bounds.maxZ + BEYOND_MAP_METRES;
  const [track, otherTrack] = viaduct.osmWayIds.map((wayId) => {
    const way = ways.find((candidate) => candidate.id === wayId);
    if (!way) throw new Error(`roads.json → viaducts "${viaduct.name}": there is no way ${wayId} in the OSM download`);
    return wayPoints(way).filter(isNearMap);
  });
  const middleLine = track.map((point) => {
    if (!otherTrack) return point;
    const beside = otherTrack.slice(1).map((end, index) => nearestPointOnSegment(point.x, point.z, otherTrack[index], end));
    const nearest = beside.reduce((best, spot) => (Math.hypot(spot.x - point.x, spot.z - point.z) < Math.hypot(best.x - point.x, best.z - point.z) ? spot : best));
    return { x: (point.x + nearest.x) / 2, z: (point.z + nearest.z) / 2 };
  });
  const centreLine: WorldPoint[] = [];
  walkAlong(middleLine, 0, () => flyoverRules.sampleEveryMetres, (point) => centreLine.push(point));
  centreLine.push(middleLine[middleLine.length - 1]);
  const pillars: number[] = [];
  walkAlong(middleLine, flyoverRules.pillarsEveryMetres / 2, () => flyoverRules.pillarsEveryMetres, (point, direction) => {
    const isOnRoadBelow = roadSegmentsNear(point).some((segment) => distanceToSegment(point.x, point.z, segment.start, segment.end) < segment.halfWidth + flyoverRules.pillarClearOfRoadsMetres);
    if (!isOnRoadBelow && !isOnABuilding(point)) pillars.push(roundToDecimetre(point.x), roundToDecimetre(point.z), Math.round(compassHeading(direction)));
  });
  return { name: viaduct.name, centreLine: flatten(centreLine), heightsMetres: centreLine.map(() => viaduct.heightMetres), halfWidthMetres: viaduct.widthMetres / 2, pillars };
});
// Whatever stands under a viaduct must fit there: nothing says how tall those houses are, so the guess gives way.
for (const viaduct of viaducts) {
  const roomMetres = viaduct.heightsMetres[0] - streetStyles.flyovers.deckThicknessMetres;
  const line = pointsFromFlat(viaduct.centreLine);
  const isUnderIt = (spot: WorldPoint, marginMetres: number) => line.some((start, index) => index + 1 < line.length && distanceToSegment(spot.x, spot.z, start, line[index + 1]) < viaduct.halfWidthMetres + marginMetres);
  const mostFloors = Math.floor((roomMetres - buildingStyles.rooftop.parapetHeightMetres - buildingStyles.waterTank.heightMetres) / floorHeight);
  for (const building of buildings) {
    const outline = pointsFromFlat(building.footprint);
    const touchesIt = outline.some((corner, index) => {
      const next = outline[(index + 1) % outline.length];
      return [0, 0.25, 0.5, 0.75].some((share) => isUnderIt({ x: corner.x + (next.x - corner.x) * share, z: corner.z + (next.z - corner.z) * share }, 0.5));
    });
    if (!touchesIt) continue;
    building.floors = Math.min(building.floors, mostFloors);
    building.stairRoom = false;
    if (building.builtOutFromFloor !== null && building.builtOutFromFloor >= building.floors) building.builtOutFromFloor = null;
  }
  for (const tree of trees) if (isUnderIt(tree, tree.heightMetres / 3)) tree.heightMetres = Math.min(tree.heightMetres, roomMetres - 2);
}
// A road can pass under a flyover, not through the solid foot of its ramp.
for (const way of roadWaysOnGround) {
  walkAlong(wayPoints(way), 0, () => flyoverRules.sampleEveryMetres / 4, (point) => {
    const rampMetres = raisedGround.heightAt(point.x, point.z, Infinity) - raisedGround.heightAt(point.x, point.z);
    if (rampMetres < flyoverRules.wallFromMetres || rampMetres >= flyoverRules.solidBelowMetres) return;
    const { lat, lon } = toLatLon(point.x, point.z);
    throw new Error(`roads.json → flyovers: road ${way.id} runs through a ramp only ${rampMetres.toFixed(1)} m high at ${lat.toFixed(6)}, ${lon.toFixed(6)}; let the ramp begin after it (splits) or move one of them`);
  });
}
// A bank that ran into water would lift the water's edge with it; nothing in the game can draw that.
for (const area of areas) {
  if (area.kind === 'water' && area.points.some((corner) => raisedGround.bankHeightAt(corner.x, corner.z) > 0)) throw new Error('A raised road\'s bank reaches a pond or lake; shorten the raised part in roads.json → raised, or narrow the slope in generation-rules.json → raisedRoads');
}
for (let wallPoint = 0; nala && wallPoint < nala.walls.length; wallPoint += 6) {
  const isLifted = raisedGround.bankHeightAt(nala.walls[wallPoint], nala.walls[wallPoint + 1]) > 0 || raisedGround.bankHeightAt(nala.walls[wallPoint + 2], nala.walls[wallPoint + 3]) > 0;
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
const roadPatches: Array<RoadSpot & { kind: string; lengthMetres: number; widthMetres: number }> = [];
const drainPieces: Array<RoadSpot & { lengthMetres: number; covered: boolean }> = [];
const dividerPieces: Array<RoadSpot & { lengthMetres: number; widthMetres: number }> = [];
const pavementPieces: Array<RoadSpot & { lengthMetres: number; widthMetres: number }> = [];
/** Dividers without a railing: two low kerbs with dirt between them. */
const lowKerbPieces: typeof pavementPieces = [];

const detailRules = rules.roadDetails;
const outlineOfPiece = (piece: RoadSpot & { lengthMetres: number; widthMetres: number }) => rectangle(piece, piece.headingDegrees, piece.lengthMetres, piece.widthMetres);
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

const paving = areas.filter((area) => area.kind === 'paved').map((area) => area.points);
for (const way of roadWaysOnGround) {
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

  const patchRule = detailRules.patches.byRoadKind[kind];
  if (patchRule) {
    const random = randomFor('patches');
    const { lengthMetres, widthMetres: patchWidthMetres, sidewaysShareOfHalfWidth, keepClearOfRoadEndsMetres: clearOfEnds } = detailRules.patches;
    for (const { value } of patchRule.kinds) if (!streetStyles.roadDetails.patches.kinds[value]) throw new Error(`generation-rules.json → roadDetails → patches has "${value}", which has no look in street-styles.json → roadDetails → patches → kinds`);
    walkAlong(line, clearOfEnds, () => random.between(patchRule.gapMetres.min, patchRule.gapMetres.max), (point, direction, distanceAlong, totalLength) => {
      const patch = {
        ...spotBeside(point, direction, random.between(-1, 1) * sidewaysShareOfHalfWidth * halfWidth),
        kind: random.pickWeighted(patchRule.kinds, patchRule.kinds.map((option) => option.weight)).value,
        lengthMetres: roundToDecimetre(random.between(lengthMetres.min, lengthMetres.max)),
        widthMetres: roundToDecimetre(Math.min(widthMetres * 0.8, random.between(patchWidthMetres.min, patchWidthMetres.max))),
      };
      // Mostly along the road, never quite straight.
      patch.headingDegrees = Math.round((patch.headingDegrees + random.between(-20, 20) + 360) % 360);
      if (distanceAlong <= totalLength - clearOfEnds && isOpenRoad(patch)) roadPatches.push(patch);
    });
  }

  const pavementRules = detailRules.pavements;
  const pavementOn = roadCorrectionOf(way)?.pavementOn ?? (pavementRules.onRoadKinds.includes(kind) ? 'both' : null);
  if (pavementOn && pavementOn !== 'none') {
    const { widthMetres: pavementWidth, pieceLengthMetres, clearOfOtherRoadsMetres, clearOfPillarsMetres } = pavementRules;
    const pavementsOfOtherWays = pavementPieces.map(outlineOfPiece);
    for (const side of [1, -1].filter((candidate) => pavementOn === 'both' || pavementOn === (candidate === 1 ? 'right' : 'left'))) {
      walkAlong(line, pieceLengthMetres / 2, () => pieceLengthMetres, (point, direction) => {
        const piece = spotBeside(point, direction, side * (halfWidth + pavementWidth / 2));
        const spots = [-0.5, 0, 0.5].flatMap((along) =>
          [-0.45, 0.45].map((across) => ({
            x: piece.x + direction.x * along * pieceLengthMetres - direction.z * across * pavementWidth,
            z: piece.z + direction.z * along * pieceLengthMetres + direction.x * across * pavementWidth,
          })),
        );
        const isClear = spots.every(
          (spot) =>
            isOpenRoad(spot) &&
            // An empty plot often has a wall along its front.
            !emptyPlots.some(({ corners }) => isInsidePolygon(spot.x, spot.z, corners)) &&
            // Between two carriageways there may be room for one pavement only.
            !pavementsOfOtherWays.some((outline) => isInsidePolygon(spot.x, spot.z, outline)) &&
            !paving.some((outline) => isInsidePolygon(spot.x, spot.z, outline)) &&
            roadSegmentsNear(spot).every((segment) => {
              const intoRoad = segment.halfWidth - distanceToSegment(spot.x, spot.z, segment.start, segment.end);
              if (segment.wayId === way.id) return intoRoad < 0.05;
              // High overhead a flyover is no hindrance, but its ramp and its pillars are.
              if (flyoverByWayId.has(segment.wayId)) return intoRoad < 0 || raisedGround.heightAt(spot.x, spot.z, Infinity) - raisedGround.heightAt(spot.x, spot.z) >= flyoverRules.solidBelowMetres;
              return intoRoad < -clearOfOtherRoadsMetres;
            }),
        );
        const isAtAPillar = [...flyovers, ...viaducts].some((flyover) => {
          for (let pillar = 0; pillar < flyover.pillars.length; pillar += 3) if (Math.hypot(flyover.pillars[pillar] - piece.x, flyover.pillars[pillar + 1] - piece.z) < clearOfPillarsMetres + pieceLengthMetres / 2) return true;
          return false;
        });
        if (isClear && !isAtAPillar) pavementPieces.push({ ...piece, lengthMetres: pieceLengthMetres, widthMetres: pavementWidth });
      });
    }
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
  const openings = (divider.openings ?? []).map(({ at, lengthMetres }) => ({ ...toWorld(at.lat, at.lon), reachMetres: lengthMetres / 2 }));
  const isCrossedHere = (spot: WorldPoint) =>
    openings.some((opening) => Math.hypot(spot.x - opening.x, spot.z - opening.z) < opening.reachMetres) ||
    roadSegmentsNear(spot).some(
      (segment) =>
        !divider.betweenOsmWayIds.includes(segment.wayId) && distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + dividerRules.openBeyondCrossingMetres,
    );

  // Walking the first carriageway, the divider is the line of spots halfway across to the second.
  let metresSinceLamp = 0;
  let previous: { middle: WorldPoint; gapMetres: number } | null = null;
  walkAlong(wayPoints(firstWay), 0, () => dividerRules.pieceLengthMetres, (point) => {
    const opposite = nearestOnSecondLine(point);
    const apartMetres = Math.hypot(opposite.x - point.x, opposite.z - point.z);
    const gapMetres = apartMetres - halfWidths;
    // Midway between the two edges, which is not midway between the two centre lines when one road is wider.
    const shareAcross = apartMetres === 0 ? 0.5 : (roadTypeOf(firstWay).widthMetres / 2 + gapMetres / 2) / apartMetres;
    const current = { middle: { x: point.x + (opposite.x - point.x) * shareAcross, z: point.z + (opposite.z - point.z) * shareAcross }, gapMetres };
    const before = previous;
    previous = apartMetres <= dividerRules.furthestApartMetres ? current : null;
    if (!before || !previous) return;
    const lengthMetres = Math.hypot(current.middle.x - before.middle.x, current.middle.z - before.middle.z);
    if (lengthMetres === 0) return;
    const direction = { x: (current.middle.x - before.middle.x) / lengthMetres, z: (current.middle.z - before.middle.z) / lengthMetres };
    const piece = spotBeside({ x: (before.middle.x + current.middle.x) / 2, z: (before.middle.z + current.middle.z) / 2 }, direction, 0);
    if (!isOpenRoad(piece) || [before.middle, piece, current.middle].some(isCrossedHere)) return;
    const widthMetres = Math.max(dividerRules.kerbWidthMetres.min, Math.min(dividerRules.kerbWidthMetres.max, (before.gapMetres + current.gapMetres) / 2));
    if (divider.withRailing === false) {
      // Where the side road runs into the main road the two overlap: a kerb there would stand across the lanes.
      if ((before.gapMetres + current.gapMetres) / 2 < 0) return;
      lowKerbPieces.push({ ...piece, lengthMetres: roundToCentimetre(lengthMetres), widthMetres: roundToDecimetre(Math.min(widthMetres, dividerRules.lowKerbAtMostMetres)) });
      return;
    }
    dividerPieces.push({ ...piece, lengthMetres: roundToCentimetre(lengthMetres), widthMetres: roundToDecimetre(widthMetres) });
    metresSinceLamp += lengthMetres;
    if (metresSinceLamp < dividerRules.lamps.everyMetres || isOnFlyoverStrip(piece)) return;
    metresSinceLamp = 0;
    roadsideThings.push({ kind: dividerRules.lamps.kind, x: roundToDecimetre(piece.x), z: roundToDecimetre(piece.z), headingDegrees: Math.round(piece.headingDegrees + 90) % 360 });
  });
}

// ---------------------------------------------------------------------------
// How high the houses stand, and what leads up to them: steps, a ramp, a raised strip
// ---------------------------------------------------------------------------

const highestGroundUnder = (building: Building) => Math.max(...pointsFromFlat(building.footprint).map((corner) => raisedGround.heightAt(corner.x, corner.z)));
/** The middle of the wall that faces the road, and which way is out. */
function middleOfFront(building: Building): { middle: WorldPoint; along: WorldPoint; outward: WorldPoint; lengthMetres: number } | null {
  if (building.frontEdge === null) return null;
  const outline = pointsFromFlat(building.footprint);
  const [start, end] = [outline[building.frontEdge], outline[(building.frontEdge + 1) % outline.length]];
  const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
  const along = { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
  const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
  const isInside = isInsidePolygon(middle.x - along.z * 0.1, middle.z + along.x * 0.1, outline);
  return { middle, along, outward: isInside ? { x: along.z, z: -along.x } : { x: -along.z, z: along.x }, lengthMetres };
}
/** Poles, people and things that stand somewhere, by the square of the map they are in, so a house only asks about its own. */
const STANDING_SQUARE_METRES = 6;
const standingBySquare = new Map<string, Array<{ spot: WorldPoint; reachMetres: number }>>();
for (const standing of [
  ...poles.map((pole) => ({ spot: pole as WorldPoint, reachMetres: streetStyles.poles.radiusMetres.bottom + 0.1 })),
  ...roadsideThingSpots.map(({ spot, look }) => ({ spot, reachMetres: Math.max(look.solidAlongMetres, look.solidAcrossMetres) / 2 })),
  ...stillPeople.map((person) => ({ spot: person as WorldPoint, reachMetres: streetStyles.stillPeople.solidWidthMetres })),
  ...parkedVehicles.flatMap((vehicle) => circlesCovering(vehicle, vehicle.headingDegrees, streetStyles.vehicles[vehicle.type].lengthMetres, streetStyles.vehicles[vehicle.type].widthMetres).map((circle) => ({ spot: circle, reachMetres: circle.radius }))),
]) {
  const squaresAround = Math.ceil(standing.reachMetres / STANDING_SQUARE_METRES);
  for (let east = -squaresAround; east <= squaresAround; east++) {
    for (let south = -squaresAround; south <= squaresAround; south++) {
      const square = `${Math.floor(standing.spot.x / STANDING_SQUARE_METRES) + east},${Math.floor(standing.spot.z / STANDING_SQUARE_METRES) + south}`;
      standingBySquare.set(square, [...(standingBySquare.get(square) ?? []), standing]);
    }
  }
}
const isSomethingStandingAt = (spot: WorldPoint) =>
  standingBySquare.get(`${Math.floor(spot.x / STANDING_SQUARE_METRES)},${Math.floor(spot.z / STANDING_SQUARE_METRES)}`)?.some((standing) => Math.hypot(standing.spot.x - spot.x, standing.spot.z - spot.z) < standing.reachMetres) ?? false;

/** How far something may come out from the front of a house before it lies in a road, a neighbour, a wall or anything else that stands there. */
function roomInFrontOf(building: Building): number {
  const { ontoRoadMetres, furthestOutMetres } = rules.buildings.plinths;
  const front = middleOfFront(building)!;
  const LOOK_EVERY_METRES = 0.1;
  const outline = pointsFromFlat(building.footprint);
  // Close enough together that no pole is missed between two of them.
  const spotCount = Math.max(5, Math.ceil(front.lengthMetres / 0.3));
  const spots = Array.from({ length: spotCount }, (_, spot) => (spot + 0.5) / spotCount - 0.5).map((share) => ({ x: front.middle.x + front.along.x * front.lengthMetres * share, z: front.middle.z + front.along.z * front.lengthMetres * share }));
  const others = [...outlinesNear(spots)].filter((other) => other !== outline && !(other[0].x === outline[0].x && other[0].z === outline[0].z));
  const clearances = spots.map((from) => {
    for (let outMetres = 0.05; outMetres < furthestOutMetres; outMetres += LOOK_EVERY_METRES) {
      const spot = { x: from.x + front.outward.x * outMetres, z: from.z + front.outward.z * outMetres };
      if (roadSegmentsNear(spot).some((segment) => !flyoverByWayId.has(segment.wayId) && distanceToSegment(spot.x, spot.z, segment.start, segment.end) <= segment.halfWidth)) {
        // A little of the road may be taken, up to whatever is parked there.
        for (let onRoad = 0; onRoad < ontoRoadMetres; onRoad += LOOK_EVERY_METRES) {
          if (isSomethingStandingAt({ x: spot.x + front.outward.x * onRoad, z: spot.z + front.outward.z * onRoad })) return Math.max(0, outMetres + onRoad - 0.15);
        }
        return outMetres + ontoRoadMetres;
      }
      if (others.some((other) => isInsidePolygon(spot.x, spot.z, other)) || isSomethingStandingAt(spot)) return Math.max(0, outMetres - 0.15);
    }
    return furthestOutMetres;
  });
  return Math.min(furthestOutMetres, ...clearances);
}
let raisedHouses = 0;
for (const building of buildings) {
  const front = middleOfFront(building);
  // An open corridor along the front is walked onto from the yard (a school).
  if (!front || building.corridorWalls.length > 0) continue;
  if (building.handmadeFronts) {
    // Its steps are put in by hand as well.
    building.floorAboveStreetMetres = entrancesSetByHand.get(building.id)?.plinthMetres ?? 0;
    continue;
  }
  const { plinths } = rules.buildings;
  const { highestStepMetres, treadMetres } = buildingStyles.entrances;
  const random = new SeededRandom(`plinth:${building.id}`);
  const pick = <Value>(options: Array<{ value: Value; weight: number }>) => random.pickWeighted(options, options.map((option) => option.weight)).value;
  const wantedMetres = pick(building.shopFront ? plinths.shops : plinths.homes);
  const wantedEntrance = pick(building.shopFront ? plinths.shopEntrances : plinths.homeEntrances);
  const byHand = entrancesSetByHand.get(building.id);
  const roomMetres = Math.floor(roomInFrontOf(building) * 10) / 10;
  // The door sill is a step of its own; what is above it needs treads, and those need room.
  const sillMetres = ((building.shopFront ? buildingStyles.shopGroundFloor.step.heightMetres : buildingStyles.homeGroundFloor.door.bottomMetres) * floorHeightOf(building)) / floorHeight;
  const highestThatFits = (Math.floor(roomMetres / treadMetres.min + 0.001) + 1) * highestStepMetres * 1.15;
  const uphillMetres = Math.max(0, highestGroundUnder(building) - raisedGround.heightAt(front.middle.x, front.middle.z));
  const plinthMetres = Math.max(0, Math.min(byHand?.plinthMetres ?? wantedMetres, highestThatFits - sillMetres - uphillMetres));
  building.floorAboveStreetMetres = roundToCentimetre(uphillMetres + plinthMetres);
  if (plinthMetres > 0.05) raisedHouses++;
  if (roomMetres >= treadMetres.min) Object.assign(building, { entrance: byHand?.entrance ?? wantedEntrance, entranceRoomMetres: roundToDecimetre(roomMetres) });
}
// Nobody leaves a heap on their own steps, unless somebody saw it there (roadside.json → heaps, added after this).
{
  const entranceOutlinesBySquare = new Map<string, WorldPoint[][]>();
  const squareOf = (spot: WorldPoint) => `${Math.floor(spot.x / STANDING_SQUARE_METRES)},${Math.floor(spot.z / STANDING_SQUARE_METRES)}`;
  for (const building of buildings) {
    const handmadeSteps = building.handmadeFronts?.filter(({ edge }) => edge === building.frontEdge).flatMap(({ blocks, ramps }) => [...blocks.filter((block) => block.isSolid), ...ramps]) ?? [];
    if (!building.entrance && handmadeSteps.length === 0) continue;
    const { middle, along, outward, lengthMetres } = middleOfFront(building)!;
    // A heap is round: its middle has to be this much further out than hand-made steps are deep.
    const HALF_A_HEAP_METRES = 0.7;
    const room = building.entrance ? building.entranceRoomMetres! : Math.max(...handmadeSteps.map(({ out }) => out[1])) + HALF_A_HEAP_METRES;
    const outline = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([side, out]) => ({ x: middle.x + (along.x * side * lengthMetres) / 2 + outward.x * out * room, z: middle.z + (along.z * side * lengthMetres) / 2 + outward.z * out * room }));
    const squares = new Set<string>();
    for (let step = 0; step <= Math.ceil(lengthMetres); step++) {
      const share = Math.min(1, step / lengthMetres) - 0.5;
      for (const out of [0, room / 2, room]) squares.add(squareOf({ x: middle.x + along.x * lengthMetres * share + outward.x * out, z: middle.z + along.z * lengthMetres * share + outward.z * out }));
    }
    for (const square of squares) entranceOutlinesBySquare.set(square, [...(entranceOutlinesBySquare.get(square) ?? []), outline]);
  }
  const stays = streetMess.filter((mess) => !entranceOutlinesBySquare.get(squareOf(mess))?.some((outline) => isInsidePolygon(mess.x, mess.z, outline)));
  streetMess.splice(0, streetMess.length, ...stays);
}

for (const { kind, at, sizeMetres, turnDegrees } of reality.roadside.heaps ?? []) {
  if (!streetStyles.nala.litter.kinds[kind]) throw new Error(`roadside.json → heaps has "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
  const spot = toWorld(at.lat, at.lon);
  streetMess.push({ kind, x: roundToDecimetre(spot.x), z: roundToDecimetre(spot.z), sizeMetres, turnDegrees });
}

/** How high the ground floor of a house is. The game works it out the same way (src/world/buildingMeshes.ts → buildingBaseHeight). */
function houseFloorOf(building: Building): number {
  const front = middleOfFront(building);
  return front && building.floorAboveStreetMetres !== undefined ? raisedGround.heightAt(front.middle.x, front.middle.z) + building.floorAboveStreetMetres : highestGroundUnder(building);
}

// A board with a real name hangs on a house, and goes up with it.
const signsOnHouses = (reality.roadside.signs ?? []).map((sign) => {
  const spot = toWorld(sign.at.lat, sign.at.lon);
  const REACHES_OUT_METRES = 1.4;
  const house = buildings.find((building) => {
    const front = middleOfFront(building);
    if (!front) return false;
    const [east, south] = [spot.x - front.middle.x, spot.z - front.middle.z];
    const outMetres = east * front.outward.x + south * front.outward.z;
    return outMetres > -0.1 && outMetres < REACHES_OUT_METRES && Math.abs(east * front.along.x + south * front.along.z) < front.lengthMetres / 2;
  });
  // On a wall put in by hand everything is measured from the street already.
  if (house?.handmadeFronts) return { ...sign, spot };
  if (house?.shopFront) house.hasNamedBoard = true;
  const heightTimes = house ? floorHeightOf(house) / floorHeight : 1;
  const liftedMetres = house ? houseFloorOf(house) - raisedGround.heightAt(spot.x, spot.z) : 0;
  return { ...sign, spot, bottomMetres: roundToCentimetre(sign.bottomMetres * heightTimes + liftedMetres), heightMetres: roundToCentimetre(sign.heightMetres * heightTimes) };
});

// ---------------------------------------------------------------------------
// Walls nobody can see: right against a neighbour that is at least as tall
// ---------------------------------------------------------------------------

{
  const roofHeightOf = (building: Building) => houseFloorOf(building) + building.floors * floorHeightOf(building);
  const houses = buildings.map((building, index) => ({ building, index, outline: pointsFromFlat(building.footprint), roofMetres: roofHeightOf(building) }));
  const housesByBucket = new Map<string, typeof houses>();
  for (const house of houses) {
    for (const key of bucketKeysFor(house.outline)) housesByBucket.set(key, [...(housesByBucket.get(key) ?? []), house]);
  }
  for (const house of houses) {
    house.building.hiddenWalls = house.outline.flatMap((start, edge) => {
      const end = house.outline[(edge + 1) % house.outline.length];
      const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
      if (lengthMetres < 0.1) return [];
      const JUST_OUTSIDE_METRES = 0.08;
      const sideways = { x: (-(end.z - start.z) / lengthMetres) * JUST_OUTSIDE_METRES, z: ((end.x - start.x) / lengthMetres) * JUST_OUTSIDE_METRES };
      const LOOK_EVERY_METRES = 0.3;
      const lookCount = Math.max(4, Math.ceil(lengthMetres / LOOK_EVERY_METRES));
      const shares = Array.from({ length: lookCount + 1 }, (_, look) => Math.min(0.98, Math.max(0.02, look / lookCount)));
      const spotsAt = (sign: number) => shares.map((share) => ({ x: start.x + (end.x - start.x) * share + sideways.x * sign, z: start.z + (end.z - start.z) * share + sideways.z * sign }));
      const outside = [1, -1].map(spotsAt).find((spots) => !isInsidePolygon(spots[lookCount >> 1].x, spots[lookCount >> 1].z, house.outline));
      if (!outside) return [];
      // Of two equally tall neighbours one keeps its wall, or the hair's breadth between them would show right through both houses.
      const covers = (other: (typeof houses)[number]) => other !== house && (other.roofMetres > house.roofMetres + 0.01 || (Math.abs(other.roofMetres - house.roofMetres) <= 0.01 && other.index < house.index));
      const isCovered = outside.every((spot) => bucketKeysFor([spot]).some((key) => housesByBucket.get(key)?.some((other) => covers(other) && isInsidePolygon(spot.x, spot.z, other.outline))));
      return isCovered ? [edge] : [];
    });
  }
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
      roadDetails: { speedBreakers: [], manholes: [], potholes: [], patches: {}, dividers: [], drains: [], pavements: [], lowKerbs: [] },
      rampWalls: [],
      fences: {},
      streetMess: {},
      roadsideThings: [],
      signs: [],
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
  chunkFor(chunkKeyAt(pole.x, pole.z)).poles.push(pole.x, pole.z, roundToDecimetre(pole.heightMetres));
}
// A wire belongs to the chunk its middle is in; it may stretch a little into the next one.
/** Wires hang at about the height of a footbridge's deck, so one that crosses it would run through whoever walks there. */
const crossesAFootbridge = ({ from, to }: { from: Point3; to: Point3 }) => {
  const LOOKS = 40;
  return Array.from({ length: LOOKS + 1 }, (_, look) => ({ x: from.x + ((to.x - from.x) * look) / LOOKS, z: from.z + ((to.z - from.z) * look) / LOOKS })).some((spot) => footbridgeDecks.some((deck) => isUnderOrOnDeck(spot, deck, footbridgeRules.keepClearMetres)));
};
for (const { from, to } of wires) {
  if (crossesAFootbridge({ from, to })) continue;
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
for (const { kind, x, z, headingDegrees, lengthMetres, widthMetres } of roadPatches) {
  (chunkFor(chunkKeyAt(x, z)).roadDetails.patches[kind] ??= []).push(x, z, headingDegrees, lengthMetres, widthMetres);
}
for (const pothole of potholes) {
  chunkFor(chunkKeyAt(pothole.x, pothole.z)).roadDetails.potholes.push(pothole.x, pothole.z, pothole.headingDegrees, pothole.lengthMetres, pothole.widthMetres);
}
for (const piece of dividerPieces) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.dividers.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.widthMetres);
}
const dividerOutlines = dividerPieces.map(outlineOfPiece);
const laidPavements = pavementPieces.filter((piece) => !dividerOutlines.some((divider) => overlapArea(outlineOfPiece(piece), divider) > 0));
for (const piece of laidPavements) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.pavements.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.widthMetres);
}
for (const piece of drainPieces) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.drains.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.covered ? 1 : 0);
}

for (const piece of fencePieces) {
  const fencesOfChunk = chunkFor(chunkKeyAt(piece.x, piece.z)).fences;
  (fencesOfChunk[piece.kind] ??= []).push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres);
}
for (const wall of rampWallPieces) {
  chunkFor(chunkKeyAt(wall.x, wall.z)).rampWalls.push(wall.x, wall.z, wall.headingDegrees, wall.lengthMetres);
}
for (const piece of lowKerbPieces) {
  chunkFor(chunkKeyAt(piece.x, piece.z)).roadDetails.lowKerbs.push(piece.x, piece.z, piece.headingDegrees, piece.lengthMetres, piece.widthMetres);
}
/** Pavement pieces by the square of the map they are in: every bit of litter and every tree on the map asks about them. */
const pavementsBySquare = new Map<string, WorldPoint[][]>();
const PAVEMENT_SQUARE_METRES = 10;
const pavementSquareOf = (x: number, z: number) => `${Math.floor(x / PAVEMENT_SQUARE_METRES)},${Math.floor(z / PAVEMENT_SQUARE_METRES)}`;
for (const piece of [...laidPavements, ...lowKerbPieces]) {
  // A piece and a heap are both far shorter than a square, so the squares around it are enough.
  for (const east of [-1, 0, 1]) {
    for (const south of [-1, 0, 1]) {
      const square = pavementSquareOf(piece.x + east * PAVEMENT_SQUARE_METRES, piece.z + south * PAVEMENT_SQUARE_METRES);
      if (!pavementsBySquare.has(square)) pavementsBySquare.set(square, []);
      pavementsBySquare.get(square)!.push(outlineOfPiece(piece));
    }
  }
}
for (const { kind, x, z, sizeMetres, turnDegrees } of streetMess) {
  if (isSolidOnAVehicle(kind, { x, z }, sizeMetres) || isOnABuilding({ x, z })) continue;
  // It lies on the ground, so a raised pavement would bury it.
  const reach = kind === 'plastic' ? 0 : sizeMetres / 2;
  if (pavementsBySquare.get(pavementSquareOf(x, z))?.some((outline) => [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(([east, south]) => isInsidePolygon(x + east, z + south, outline)))) continue;
  const messOfChunk = chunkFor(chunkKeyAt(x, z)).streetMess;
  (messOfChunk[kind] ??= []).push(x, z, sizeMetres, turnDegrees);
}
for (const { building, person } of shopkeepers) {
  person.upMetres = roundToCentimetre(houseFloorOf(building) + (buildingStyles.shopGroundFloor.step.heightMetres * floorHeightOf(building)) / floorHeight - raisedGround.heightAt(person.x, person.z));
  stillPeople.push(person);
}
for (const person of stillPeople) {
  chunkFor(chunkKeyAt(person.x, person.z)).stillPeople.push(person);
}
for (const { lines, spot, headingDegrees, bottomMetres, widthMetres, heightMetres, boardColour, letteringColour } of signsOnHouses) {
  chunkFor(chunkKeyAt(spot.x, spot.z)).signs.push({ lines, x: roundToCentimetre(spot.x), z: roundToCentimetre(spot.z), headingDegrees, bottomMetres, widthMetres, heightMetres, boardColour, letteringColour });
}
for (const thing of roadsideThings) {
  chunkFor(chunkKeyAt(thing.x, thing.z)).roadsideThings.push(thing);
}

for (const tree of trees) {
  // Where a pavement was laid later, the tree gives way.
  if (pavementsBySquare.get(pavementSquareOf(tree.x, tree.z))?.some((outline) => isInsidePolygon(tree.x, tree.z, outline))) continue;
  chunkFor(chunkKeyAt(tree.x, tree.z)).trees.push(roundToDecimetre(tree.x), roundToDecimetre(tree.z), roundToDecimetre(tree.heightMetres));
}

// What people call the roads and the parts of town (data/reality/places.json).
const regions: Region[] = reality.places.regions.map(({ name, town, outline }) => ({ name, town, outline: flatten(outline.map(({ lat, lon }) => toWorld(lat, lon))) }));
for (const { osmWayIds } of [...reality.places.roads, ...reality.places.galis]) {
  for (const wayId of osmWayIds) if (!roadWayById.has(wayId)) throw new Error(`places.json: ${wayId} is not a road the builder draws`);
}
const namedRoadByWayId = new Map(reality.places.roads.flatMap((road) => road.osmWayIds.map((wayId): [number, typeof road] => [wayId, road])));
const namedRoadOf = (way: OsmWay) => namedRoadByWayId.get(way.id) ?? namedRoadByWayId.get(osmWayIdOfStretch(way.id));
function nameOf(way: OsmWay): Pick<RoadPiece, 'name'> {
  const name = namedRoadOf(way)?.name ?? galiNames.get(way.id)?.name;
  return name ? { name } : {};
}
const isInMapBox = ({ x, z }: WorldPoint) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
const galiNames = nameGalis(
  roadWays.filter((way) => roadTypeOf(way).kind === 'gali' && !namedRoadOf(way) && wayPoints(way).some(isInMapBox)).map((way) => ({ wayId: way.id, nodes: way.nodes, line: wayPoints(way) })),
  new Set(roadWays.filter(namedRoadOf).flatMap((way) => way.nodes)),
  regions,
  reality.places,
);

// The blue board at the mouth of every gali.
let galiBoardCount = 0;
{
  const { lines, thing, bottomMetres, widthMetres, heightMetres, boardColour, letteringColour, besideGaliMetres, pastRoadEdgeMetres, oneWithinMetres } = rules.galiBoards;
  const STEP_METRES = 0.35;
  const boardsAt: WorldPoint[] = [];
  /** Beside the gali, and off the bigger road or just inside its edge. */
  const isFreeSpot = (spot: WorldPoint, galiId: number) =>
    isOpenRoad(spot) &&
    !isSomethingStandingAt(spot) &&
    roadSegmentsNear(spot).every((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) > segment.halfWidth + (segment.wayId === galiId ? 0 : pastRoadEdgeMetres.min));
  for (const way of roadWaysOnGround) {
    const gali = galiNames.get(way.id);
    const block = gali?.region.match(/^(.+) Block$/)?.[1];
    const line = wayPoints(way);
    if (!gali || !block || line.length < 2) continue;
    for (const [mouth, next] of [[line[0], line[1]], [line.at(-1)!, line.at(-2)!]]) {
      const isOnABiggerRoad = roadSegmentsNear(mouth).some((segment) => {
        const other = roadWayById.get(segment.wayId)!;
        return ['local', 'main', 'dirt'].includes(roadTypeOf(other).kind) && distanceToSegment(mouth.x, mouth.z, segment.start, segment.end) < segment.halfWidth;
      });
      if (!isOnABiggerRoad || !isInsideMapBox(mouth) || boardsAt.some((board) => Math.hypot(board.x - mouth.x, board.z - mouth.z) < oneWithinMetres)) continue;
      const lengthMetres = Math.hypot(next.x - mouth.x, next.z - mouth.z);
      const inwards = { x: (next.x - mouth.x) / lengthMetres, z: (next.z - mouth.z) / lengthMetres };
      // Out of the bigger road first, as somebody would walk who turns into the gali.
      let edgeMetres = 0;
      while (edgeMetres < lengthMetres && roadSegmentsNear(mouth).some((segment) => segment.wayId !== way.id && distanceToSegment(mouth.x + inwards.x * edgeMetres, mouth.z + inwards.z * edgeMetres, segment.start, segment.end) < segment.halfWidth)) edgeMetres += STEP_METRES;
      const spots: Array<WorldPoint & { past: number }> = [];
      for (let beside = besideGaliMetres.min; beside <= besideGaliMetres.max; beside += STEP_METRES) {
        for (let past = pastRoadEdgeMetres.min; past <= pastRoadEdgeMetres.max; past += STEP_METRES) {
          for (const side of [-1, 1]) {
            const sideways = side * (roadTypeOf(way).widthMetres / 2 + beside);
            spots.push({ past, x: mouth.x + inwards.x * (edgeMetres + past) - inwards.z * sideways, z: mouth.z + inwards.z * (edgeMetres + past) + inwards.x * sideways });
          }
        }
      }
      // Beside the gali if there is any room, or else as little as possible on the bigger road.
      const intoTheRoad = ({ past }: { past: number }) => Math.max(0, -past);
      const spot = spots.sort((one, other) => intoTheRoad(one) - intoTheRoad(other)).find((candidate) => isFreeSpot(candidate, way.id));
      if (!spot) continue;
      boardsAt.push(mouth);
      galiBoardCount++;
      // It faces whoever comes along the bigger road.
      const headingDegrees = Math.round((compassHeading({ x: -inwards.x, z: -inwards.z }) + 360) % 360);
      const chunk = chunkFor(chunkKeyAt(spot.x, spot.z));
      chunk.signs.push({ lines: lines.map((words) => fillIn(words, { block, number: gali.number })), x: roundToCentimetre(spot.x), z: roundToCentimetre(spot.z), headingDegrees, bottomMetres, widthMetres, heightMetres, boardColour, letteringColour, hasBorder: true });
      chunk.roadsideThings.push({ kind: thing, x: roundToCentimetre(spot.x), z: roundToCentimetre(spot.z), headingDegrees: (headingDegrees + 90) % 360 });
    }
  }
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
      currentPiece = { osmWayId: way.id, kind, widthMetres, widthSource, points: flatten([start, end]), ...nameOf(way), ...(roadCorrectionOf(way)?.lanes ? { lanes: roadCorrectionOf(way)!.lanes } : {}), ...(flyoverByWayId.has(way.id) ? { isFlyover: true } : {}) };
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

/** "guessed" is what the map schema takes a missing source to mean, so writing it 30,000 times would only make the files bigger. */
const leaveOutGuessedSource = (key: string, value: unknown) => {
  const isUsual = (key.endsWith('Source') && value === 'guessed') || ((key === 'sideFrontEdge' || key === 'builtOutFromFloor') && value === null) || (key === 'balconyRailing' && value === 'bars') || (key === 'bareBrickSides' && value === false) || ((key === 'hiddenWalls' || key === 'corridorWalls') && (value as number[]).length === 0) || (key === 'upMetres' && value === 0);
  return isUsual ? undefined : value;
};

for (const chunk of chunks.values()) {
  await writeFile(`${DATA_FILES.mapOutputFolder}/${chunk.key}.json`, JSON.stringify(chunk, leaveOutGuessedSource));
}

const manifest: MapManifest = {
  generatedAt: new Date().toISOString(),
  chunkSizeMetres: mapArea.chunkSizeMetres,
  bounds,
  chunkKeys: [...chunks.keys()].sort(),
  buildingCount: buildings.length,
  regions,
  areas: areas.map(({ kind, name, points }): Area => ({ kind, name, outline: flatten(points) })),
  waterLines: waterLines.map(({ name, widthMetres, linePoints, isNala }): WaterLine => ({ name, widthMetres, points: flatten(linePoints), isNala })),
  nala,
  terrain,
  raisedRoads,
  flyovers,
  viaducts,
  footbridges,
  groundLitter,
};
await writeFile(`${DATA_FILES.mapOutputFolder}/manifest.json`, JSON.stringify(manifest));

// The walking network: every OSM point on a walkable road inside the map, and the
// stretches of road between neighbouring points. Shared points join roads at junctions.
const pointNumberByNodeId = new Map<number, number>();
const walkingNetwork: WalkingNetwork = { points: [], links: [], linkHalfWidths: [], linkClearHalfWidths: [], flyoverLinks: [], linkKinds: [], oneWayLinks: [] };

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
    // OSM draws a one-way road in the direction it is driven; "-1" means the other way round.
    const isOneWay = way.tags?.oneway === 'yes' || way.tags?.oneway === '-1' || way.tags?.junction === 'roundabout';
    const [first, second] = way.tags?.oneway === '-1' ? [index + 1, index] : [index, index + 1];
    if (isOneWay) walkingNetwork.oneWayLinks.push(walkingNetwork.linkKinds.length);
    walkingNetwork.links.push(pointNumberFor(way.nodes[first]), pointNumberFor(way.nodes[second]));
    walkingNetwork.linkHalfWidths.push(widthMetres / 2);
    walkingNetwork.linkClearHalfWidths.push(clearHalfWidthOf(from, to, widthMetres / 2));
    if (flyoverByWayId.has(way.id)) walkingNetwork.flyoverLinks.push(walkingNetwork.linkKinds.length);
    walkingNetwork.linkKinds.push(kind);
  }
}
await writeFile(`${DATA_FILES.mapOutputFolder}/walking-network.json`, JSON.stringify(walkingNetwork));

const countOf = (source: Building['source']) => buildings.filter((building) => building.source === source).length;
console.log(`Roads: ${roadWays.length} OSM ways (${reality.roads.length} corrected by hand, ${reality.measuredRoadWidths.length} measured, ${stretchWidthByWayId.size} stretches of changing width, ${reality.measuredRoadPositions.length} points moved to the middle of their gap)`);
console.log(`Road surface painted on the satellite picture: ${reality.paintedRoadStrokes.length} strokes; ${roadsFollowingPaint} roads take their width from it, ${pointsMovedOntoPaint} road points moved onto it, ${pointsAddedToFollowPaint} added to follow it`);
console.log(`Widths marked on the satellite picture: ${reality.observedRoadWidthSpots.length} spots (${spotsFarFromEveryRoad} too far from any road to use, ${spotsOnRoadsSetByHand} on roads already set in roads.json)`);
console.log(`Buildings: ${countOf('osm')} from OSM + ${countOf('satellite')} traced from satellite + ${countOf('traced')} traced by hand + ${countOf('generated')} generated`);
console.log(`Houses: ${trimmedOffRoads} cut back to the edge of the road, ${droppedByTrimming} left out for standing mostly on one, ${wallsMovedOut} walls moved out to meet the neighbour, ${emptyPlots.length} empty plots`);
console.log(`Street mess: ${streetMess.length} heaps, slabs and broken bricks beside the roads`);
console.log(`Roadside set by hand: ${fencePieces.length} pieces of fence (${fenceLines.length} fences), ${treesInRows} trees in ${reality.roadside.treeRows.length} rows, ${roadsideThings.length} single things`);
console.log(`People who stay put: ${shopkeepers.length} shopkeepers in their shops, ${peoplePlacedByHand} placed by hand`);
console.log(`Real buildings dropped from cleared roads: ${droppedFromClearedRoads}, small ones dropped by zones: ${droppedByZones}, dropped because a bigger real outline covers them: ${droppedAsOverlapping}; corners pulled back out of a neighbour's wall: ${cornersPulledBack}`);
console.log(`Street: ${poles.length} electric poles, ${wires.length} cables, ${parkedVehicles.length} parked vehicles`);
console.log(`Road details: ${speedBreakers.length} speed breakers, ${manholes.length} sewer covers, ${potholes.length} potholes, ${roadPatches.length} patches, ${drainPieces.length} drain pieces, ${dividerPieces.length} pieces of divider, ${laidPavements.length} pieces of raised pavement`);
console.log(`Trees: ${trees.length}${landCover ? '' : ' (no land cover file, so no trees and houses generated everywhere)'}`);
console.log(`Parks and water: ${areas.length} areas, ${waterLines.length} canal lines`);
console.log(`Parking grounds and dump yards: ${sheds.length} sheds, ${Object.values(groundLitter).reduce((sum, spots) => sum + spots.length / 4, 0)} bits of kachra`);
console.log(`Land: from ${Math.min(...terrain.heightsMetres)} to ${Math.max(...terrain.heightsMetres)} m against the start (estimated)`);
console.log(`Footbridges: ${footbridges.map(({ name, columns }) => `${name}, on ${columns.length / 4} columns`).join("; ")}`);
console.log(`Flyovers: ${flyovers.length} roads on ${flyovers.reduce((sum, flyover) => sum + flyover.pillars.length / 3, 0)} pillars`);
console.log(`Blue boards at the mouths of galis: ${galiBoardCount}`);
console.log(`Houses above the street: ${raisedHouses}, with a way up: ${buildings.filter((building) => building.entrance).length}`);
console.log(`Raised roads: ${raisedRoads.length - reality.raisedRoads.length} galis; ${raisedRoads.slice(0, reality.raisedRoads.length).map((road) => `${road.name} (${road.centreLine.length / 2} points, up to ${Math.max(...road.heightsMetres)} m)`).join('; ') || 'none'}`);
if (nala) console.log(`Nala: ${nala.centreLine.length / 2} points dug in, ${nala.walls.length / 6} wall pieces, ${Object.values(nala.litter).reduce((sum, spots) => sum + spots.length / 4, 0)} bits of litter`);
console.log(`Walking network: ${walkingNetwork.points.length / 2} points, ${walkingNetwork.links.length / 2} links`);
console.log(`Wrote ${chunks.size} chunks + manifest + walking network to ${DATA_FILES.mapOutputFolder}/`);
