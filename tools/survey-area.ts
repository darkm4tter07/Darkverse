// Measures the real layout from the satellite-traced building outlines, and saves the
// results as data the map builder uses.
//
//   npm run map:survey      (then npm run map:build to use the results)
//
// Writes:
//   data/reality/measured-road-widths.json     every gali's width = gap between the building
//                                              fronts on its two sides, stretch by stretch
//                                              where it changes (used by map:build)
//   data/reality/measured-road-positions.json  road points moved to the middle of that gap
//                                              (used by map:build)
//   data/reality/area-survey.json           frontage, depth, size and gaps of the houses
//                                           in the focus area (to tune generation-rules.json)
//
// Hand corrections in data/reality/roads.json still win over measured widths.

import { writeFile } from 'node:fs/promises';
import { generationRules, mapArea } from '../src/config/worldConfig';
import type { AreaSurvey, MeasuredRoadPositions, MeasuredRoadWidths } from '../src/schema/realitySchemas';
import { toWorld, type WorldPoint } from '../src/world/projection';
import { acrossOf, moveThatSuitsAll, type MoveAsked } from './roadMoves';
import { DATA_FILES, readJson, readReality, roadsSetByHand } from './dataFiles';
import { distanceToSegment, isInsidePolygon, polygonArea, roundToDecimetre } from '../src/world/geometry';

const measurement = generationRules.roadWidthMeasurement;

// ---------------------------------------------------------------------------
// Inputs: real building outlines and OSM roads
// ---------------------------------------------------------------------------

interface SatelliteBuilding {
  id: string;
  outline: [number, number][];
}
const { buildings: satelliteBuildings } = (await readJson(DATA_FILES.satelliteBuildings)) as { buildings: SatelliteBuilding[] };
const outlines: WorldPoint[][] = satelliteBuildings.map((building) => building.outline.slice(0, -1).map(([lon, lat]) => toWorld(lat, lon)));

interface OsmElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
}
const osm = (await readJson(DATA_FILES.osm)) as { elements: OsmElement[] };
const nodePositions = new Map<number, WorldPoint>();
for (const element of osm.elements) if (element.type === 'node') nodePositions.set(element.id, toWorld(element.lat!, element.lon!));
const roads = osm.elements
  .filter((element) => element.type === 'way' && element.tags?.highway && generationRules.roadTypes[element.tags.highway]?.housesAlongside)
  .map((way) => ({
    id: way.id,
    kind: generationRules.roadTypes[way.tags!.highway].kind,
    points: way.nodes!.map((nodeId) => nodePositions.get(nodeId)).filter((point): point is WorldPoint => point !== undefined),
  }));

// ---------------------------------------------------------------------------
// A coarse grid of building edges, so each ray only tests the edges near it
// ---------------------------------------------------------------------------

const GRID_CELL_METRES = 20;
type Edge = { start: WorldPoint; end: WorldPoint; buildingIndex: number };
const edgesByCell = new Map<string, Edge[]>();
const cellKey = (x: number, z: number) => `${Math.floor(x / GRID_CELL_METRES)},${Math.floor(z / GRID_CELL_METRES)}`;

outlines.forEach((outline, buildingIndex) => {
  outline.forEach((start, index) => {
    const end = outline[(index + 1) % outline.length];
    const cells = new Set([cellKey(start.x, start.z), cellKey(end.x, end.z), cellKey((start.x + end.x) / 2, (start.z + end.z) / 2)]);
    for (const key of cells) {
      if (!edgesByCell.has(key)) edgesByCell.set(key, []);
      edgesByCell.get(key)!.push({ start, end, buildingIndex });
    }
  });
});

function edgesNear(point: WorldPoint, reachMetres: number): Edge[] {
  const found = new Set<Edge>();
  const cellsAway = Math.ceil(reachMetres / GRID_CELL_METRES);
  const column = Math.floor(point.x / GRID_CELL_METRES);
  const row = Math.floor(point.z / GRID_CELL_METRES);
  for (let columnOffset = -cellsAway; columnOffset <= cellsAway; columnOffset++) {
    for (let rowOffset = -cellsAway; rowOffset <= cellsAway; rowOffset++) {
      for (const edge of edgesByCell.get(`${column + columnOffset},${row + rowOffset}`) ?? []) found.add(edge);
    }
  }
  return [...found];
}

/** Distance along a ray to the first building edge it hits, or Infinity within `reachMetres`. */
function distanceToFirstBuilding(origin: WorldPoint, direction: WorldPoint, reachMetres: number): number {
  let nearest = Infinity;
  for (const { start, end } of edgesNear(origin, reachMetres)) {
    const edgeX = end.x - start.x;
    const edgeZ = end.z - start.z;
    const denominator = direction.x * edgeZ - direction.z * edgeX;
    if (Math.abs(denominator) < 1e-9) continue;
    const alongRay = ((start.x - origin.x) * edgeZ - (start.z - origin.z) * edgeX) / denominator;
    const alongEdge = ((start.x - origin.x) * direction.z - (start.z - origin.z) * direction.x) / denominator;
    if (alongRay > 0 && alongRay <= reachMetres && alongEdge >= 0 && alongEdge <= 1) nearest = Math.min(nearest, alongRay);
  }
  return nearest;
}

function isInsideAnyBuilding(point: WorldPoint): boolean {
  const nearbyBuildings = new Set(edgesNear(point, 1).map((edge) => edge.buildingIndex));
  return [...nearbyBuildings].some((buildingIndex) => isInsidePolygon(point.x, point.z, outlines[buildingIndex]));
}

function percentile(sortedValues: number[], share: number): number {
  return sortedValues[Math.min(sortedValues.length - 1, Math.floor(share * sortedValues.length))];
}

function spreadOf(values: number[]) {
  const sorted = [...values].sort((first, second) => first - second);
  const at = (share: number) => roundToDecimetre(percentile(sorted, share));
  return { count: values.length, p10: at(0.1), p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9) };
}

// ---------------------------------------------------------------------------
// 1. Roads: looking across each one every few metres, from house front to house front
// ---------------------------------------------------------------------------

/** One look across a road: how far apart the house fronts are, and where the middle of that gap is. */
interface LookAcross {
  alongMetres: number;
  frontToFrontMetres: number;
  /** How far the middle of the gap lies from OSM's line, towards the road's `acrossOf` side; negative is the other side. */
  middleLiesAcrossMetres: number;
}


/** Every look across a road where both sides have a house in reach, and the road's length. */
function looksAcross(points: WorldPoint[]): { looks: LookAcross[]; lengthMetres: number } {
  const looks: LookAcross[] = [];
  let lengthMetres = 0;
  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index];
    const end = points[index + 1];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (length === 0) continue;
    const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
    const across = acrossOf(along);
    for (let distance = measurement.sampleEveryMetres / 2; distance < length; distance += measurement.sampleEveryMetres) {
      const origin = { x: start.x + along.x * distance, z: start.z + along.z * distance };
      // OSM's centre line sometimes runs through a house; such a spot can't be measured.
      if (isInsideAnyBuilding(origin)) continue;
      const towardsAcross = distanceToFirstBuilding(origin, across, measurement.lookSidewaysUpToMetres);
      const awayFromAcross = distanceToFirstBuilding(origin, { x: -across.x, z: -across.z }, measurement.lookSidewaysUpToMetres);
      if (!Number.isFinite(towardsAcross) || !Number.isFinite(awayFromAcross)) continue;
      looks.push({ alongMetres: lengthMetres + distance, frontToFrontMetres: towardsAcross + awayFromAcross, middleLiesAcrossMetres: (towardsAcross - awayFromAcross) / 2 });
    }
    lengthMetres += length;
  }
  return { looks, lengthMetres };
}

/** Missing houses only ever make a gap look wider, so a low percentile is the honest gap. */
function usualFrontToFront(looks: LookAcross[]): number {
  return percentile(looks.map((look) => look.frontToFrontMetres).sort((first, second) => first - second), measurement.percentile);
}

/** The road's own width from a set of looks across it: the usual gap, less the strip between road and house on each side. */
function roadWidthFrom(looks: LookAcross[]): number {
  const roadOnly = usualFrontToFront(looks) - generationRules.gapBetweenRoadAndHouseMetres * 2;
  return roundToDecimetre(Math.min(measurement.widthMetres.max, Math.max(measurement.widthMetres.min, roadOnly)));
}

/**
 * A road's stretches of different width, in order: see generation-rules.json → roadWidthMeasurement → stretches.
 * One stretch (or none) means the road is the same width all along, as far as the houses can tell.
 */
function stretchesOf(looks: LookAcross[], lengthMetres: number): Array<{ fromMetres: number; widthMetres: number }> {
  const pieceCount = Math.max(1, Math.round(lengthMetres / measurement.stretches.lengthMetres));
  const pieceLength = lengthMetres / pieceCount;
  const looksByPiece: LookAcross[][] = Array.from({ length: pieceCount }, () => []);
  for (const look of looks) looksByPiece[Math.min(pieceCount - 1, Math.floor(look.alongMetres / pieceLength))].push(look);
  const measuredWidths = looksByPiece.map((pieceLooks) => (pieceLooks.length >= measurement.minimumSamples ? roadWidthFrom(pieceLooks) : null));

  // A wide piece on its own, with a narrower measured piece next along on each side it has one, is left out.
  const isMuchWiderThan = (piece: number, other: number | undefined) => other !== undefined && measuredWidths[piece]! - measuredWidths[other]! >= measurement.stretches.newStretchFromDifferenceMetres;
  const measuredPieces = measuredWidths.flatMap((width, piece) => (width === null ? [] : [piece]));
  const trustedPieces = measuredPieces.filter((piece, position) => {
    const neighbours = [measuredPieces[position - 1], measuredPieces[position + 1]].filter((neighbour) => neighbour !== undefined);
    return neighbours.length === 0 || !neighbours.every((neighbour) => isMuchWiderThan(piece, neighbour));
  });

  const stretches: Array<{ fromMetres: number; widthMetres: number; looks: LookAcross[] }> = [];
  for (const piece of trustedPieces) {
    const current = stretches[stretches.length - 1];
    if (current && Math.abs(measuredWidths[piece]! - current.widthMetres) < measurement.stretches.newStretchFromDifferenceMetres) {
      // Much the same width: one stretch, measured from all its looks together.
      current.looks.push(...looksByPiece[piece]);
      current.widthMetres = roadWidthFrom(current.looks);
    } else {
      // The first stretch runs from the road's start, whatever piece the houses begin at.
      stretches.push({ fromMetres: current ? roundToDecimetre(piece * pieceLength) : 0, widthMetres: measuredWidths[piece]!, looks: [...looksByPiece[piece]] });
    }
  }
  // Merging can leave two neighbours the same width after all.
  return stretches.map(({ fromMetres, widthMetres }) => ({ fromMetres, widthMetres })).filter((stretch, index, all) => index === 0 || stretch.widthMetres !== all[index - 1].widthMetres);
}

/**
 * Whether a measured width can be trusted for this kind of road. The outlines miss bare roofs and empty plots
 * (same colour as a gali from above), which makes a gali look wide but never narrow: see
 * generation-rules.json → roadWidthMeasurement → widestGaliBelievedMetres.
 */
const isWidthBelieved = (roadKind: string, widthMetres: number) => roadKind !== 'gali' || widthMetres <= measurement.widestGaliBelievedMetres.metres;

const setByHand = roadsSetByHand(await readReality());
let galisMeasuredTooWideToBelieve = 0;
const measuredRoads: MeasuredRoadWidths['roads'] = [];
const measuredWidthsByKind = new Map<string, number[]>();
const looksByRoadId = new Map<number, LookAcross[]>();
let roadsWithStretches = 0;

for (const road of roads) {
  const { looks, lengthMetres } = looksAcross(road.points);
  looksByRoadId.set(road.id, looks);
  if (looks.length < measurement.minimumSamples) continue;
  const widthMetres = roadWidthFrom(looks);
  if (!isWidthBelieved(road.kind, widthMetres)) {
    galisMeasuredTooWideToBelieve++;
    continue;
  }
  // A road set by hand keeps the one width its owner gave it. So does a gali with a stretch too wide to believe.
  const stretchesFound = setByHand.has(road.id) ? [] : stretchesOf(looks, lengthMetres);
  const stretches = stretchesFound.every((stretch) => isWidthBelieved(road.kind, stretch.widthMetres)) ? stretchesFound : [];
  measuredRoads.push({ osmWayId: road.id, widthMetres, samples: looks.length, ...(stretches.length >= 2 ? { stretches } : {}) });
  if (stretches.length >= 2) roadsWithStretches++;

  const kindWidths = measuredWidthsByKind.get(road.kind) ?? [];
  kindWidths.push(widthMetres);
  measuredWidthsByKind.set(road.kind, kindWidths);
}

const measuredRoadWidths: MeasuredRoadWidths = {
  $schema: './schemas/measured-road-widths.schema.json',
  note: 'Written by npm run map:survey; do not edit by hand. To correct a road, add it to roads.json instead, which wins over this file.',
  measuredAt: new Date().toISOString(),
  roads: measuredRoads,
};
await writeFile(DATA_FILES.measuredRoadWidths, `${JSON.stringify(measuredRoadWidths, null, 1)}\n`);

// ---------------------------------------------------------------------------
// 1b. Road positions: moving each point of a gali to the middle of the gap between its houses
// ---------------------------------------------------------------------------

const centring = measurement.centring;

// Points that must stay where OSM has them: those on any road the survey doesn't look at (main roads,
// footpaths) and on roads set by hand. A gali that meets such a road still ends exactly on it.
const fixedNodeIds = new Set<number>();
const surveyedRoadIds = new Set(roads.map((road) => road.id));
for (const element of osm.elements) {
  if (element.type !== 'way' || !element.tags?.highway) continue;
  if (surveyedRoadIds.has(element.id) && !setByHand.has(element.id)) continue;
  for (const nodeId of element.nodes ?? []) fixedNodeIds.add(nodeId);
}

const movesAskedByNodeId = new Map<number, MoveAsked[]>();

/** The middle value of a list of numbers. */
const middleOf = (values: number[]) => percentile([...values].sort((first, second) => first - second), 0.5);

/**
 * How far off the middle of its gap one straight piece of road is, at its start and at its end: the straight
 * line that best follows the looks across it. Null when the piece has too few looks to say.
 * Middle values are used throughout (not averages), so a few bad looks cannot drag the line away.
 */
function offMiddleAtEndsOfPiece(looksOnPiece: LookAcross[], startsAtMetres: number, lengthMetres: number): { atStart: number; atEnd: number } | null {
  if (looksOnPiece.length < centring.minimumSamples) return null;
  // A look that reached past a missing house says nothing true about where the middle is.
  const widestTrusted = usualFrontToFront(looksOnPiece) + centring.ignoreGapsWiderByMetres;
  const trusted = looksOnPiece.filter((look) => look.frontToFrontMetres <= widestTrusted);
  if (trusted.length < centring.minimumSamples) return null;

  // The turn: how much further off the middle the road gets per metre along. Judged between pairs of looks.
  const changesPerMetre: number[] = [];
  for (const earlier of trusted) {
    for (const later of trusted) {
      const apartMetres = later.alongMetres - earlier.alongMetres;
      if (apartMetres >= centring.turnJudgedOverMetres) changesPerMetre.push((later.middleLiesAcrossMetres - earlier.middleLiesAcrossMetres) / apartMetres);
    }
  }
  const looksCoverMetres = trusted[trusted.length - 1].alongMetres - trusted[0].alongMetres;
  const isTurnKnown = changesPerMetre.length > 0 && looksCoverMetres >= lengthMetres * centring.turnNeedsLooksOverShare;
  const changePerMetre = isTurnKnown ? middleOf(changesPerMetre) : 0;
  const atStart = middleOf(trusted.map((look) => look.middleLiesAcrossMetres - changePerMetre * (look.alongMetres - startsAtMetres)));
  return { atStart, atEnd: atStart + changePerMetre * lengthMetres };
}

for (const road of roads) {
  if (setByHand.has(road.id)) continue;
  const nodeIds = osm.elements.find((element) => element.type === 'way' && element.id === road.id)!.nodes!.filter((nodeId) => nodePositions.has(nodeId));
  const looks = looksByRoadId.get(road.id)!;
  let startsAtMetres = 0;
  for (let index = 0; index < road.points.length - 1; index++) {
    const start = road.points[index];
    const end = road.points[index + 1];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    if (lengthMetres === 0) continue;
    const pieceStartsAt = startsAtMetres;
    startsAtMetres += lengthMetres;
    // A look too wide to believe says nothing true about where the middle of the gali is, either.
    const looksOnPiece = looks.filter(
      (look) =>
        look.alongMetres >= pieceStartsAt &&
        look.alongMetres < pieceStartsAt + lengthMetres &&
        isWidthBelieved(road.kind, look.frontToFrontMetres - generationRules.gapBetweenRoadAndHouseMetres * 2),
    );
    const offMiddle = offMiddleAtEndsOfPiece(looksOnPiece, pieceStartsAt, lengthMetres);
    if (!offMiddle) continue;
    const across = acrossOf({ x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres });
    for (const [nodeId, metres] of [[nodeIds[index], offMiddle.atStart], [nodeIds[index + 1], offMiddle.atEnd]] as const) {
      if (fixedNodeIds.has(nodeId)) continue;
      movesAskedByNodeId.set(nodeId, [...(movesAskedByNodeId.get(nodeId) ?? []), { across, metres }]);
    }
  }
}

const movedPoints: MeasuredRoadPositions['points'] = [];
for (const [osmNodeId, movesAsked] of movesAskedByNodeId) {
  let { eastMetres, southMetres } = moveThatSuitsAll(movesAsked);
  const moveMetres = Math.hypot(eastMetres, southMetres);
  if (moveMetres < centring.smallestMoveMetres) continue;
  if (moveMetres > centring.furthestMoveMetres) {
    eastMetres *= centring.furthestMoveMetres / moveMetres;
    southMetres *= centring.furthestMoveMetres / moveMetres;
  }
  movedPoints.push({ osmNodeId, eastMetres: roundToDecimetre(eastMetres), southMetres: roundToDecimetre(southMetres) });
}
movedPoints.sort((first, second) => first.osmNodeId - second.osmNodeId);

const measuredRoadPositions: MeasuredRoadPositions = {
  $schema: './schemas/measured-road-positions.schema.json',
  note: 'Written by npm run map:survey; do not edit by hand. OSM road points moved to the middle of the gap between the houses on either side. To place a road yourself, correct it in roads.json: the survey then leaves it alone.',
  measuredAt: new Date().toISOString(),
  points: movedPoints,
};
await writeFile(DATA_FILES.measuredRoadPositions, `${JSON.stringify(measuredRoadPositions, null, 1)}\n`);

// How far off the middle the surveyed roads are, before and after the moves: the check that moving helped.
const moveByNodeId = new Map(movedPoints.map((moved) => [moved.osmNodeId, moved]));
const OFF_MIDDLE_WORTH_COUNTING_METRES = 1;
function shareOffMiddle(useMovedPoints: boolean): number {
  let looksCounted = 0;
  let looksOffMiddle = 0;
  for (const road of roads) {
    if (setByHand.has(road.id)) continue;
    const nodeIds = osm.elements.find((element) => element.type === 'way' && element.id === road.id)!.nodes!.filter((nodeId) => nodePositions.has(nodeId));
    const points = road.points.map((point, index) => {
      const moved = useMovedPoints ? moveByNodeId.get(nodeIds[index]) : undefined;
      return moved ? { x: point.x + moved.eastMetres, z: point.z + moved.southMetres } : point;
    });
    const { looks } = looksAcross(points);
    if (looks.length < measurement.minimumSamples) continue;
    const widestTrusted = usualFrontToFront(looks) + centring.ignoreGapsWiderByMetres;
    for (const look of looks) {
      if (look.frontToFrontMetres > widestTrusted) continue;
      looksCounted++;
      if (Math.abs(look.middleLiesAcrossMetres) > OFF_MIDDLE_WORTH_COUNTING_METRES) looksOffMiddle++;
    }
  }
  return looksOffMiddle / Math.max(1, looksCounted);
}
const offMiddleBefore = shareOffMiddle(false);
const offMiddleAfter = shareOffMiddle(true);

// ---------------------------------------------------------------------------
// 2. Houses in the focus area: frontage, depth, size and gaps between them
// ---------------------------------------------------------------------------

const focus = mapArea.focusArea;
const focusSouthWest = toWorld(focus.south, focus.west);
const focusNorthEast = toWorld(focus.north, focus.east);
const isInFocus = (point: WorldPoint) => point.x >= focusSouthWest.x && point.x <= focusNorthEast.x && point.z <= focusSouthWest.z && point.z >= focusNorthEast.z;

/** Sides of the smallest rotated rectangle around an outline: [short side, long side]. */
function rectangleSides(outline: WorldPoint[]): [number, number] {
  let best: [number, number] = [Infinity, Infinity];
  for (let index = 0; index < outline.length; index++) {
    const start = outline[index];
    const end = outline[(index + 1) % outline.length];
    const angle = Math.atan2(end.z - start.z, end.x - start.x);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const alongValues = outline.map((point) => point.x * cos + point.z * sin);
    const acrossValues = outline.map((point) => -point.x * sin + point.z * cos);
    const width = Math.max(...alongValues) - Math.min(...alongValues);
    const height = Math.max(...acrossValues) - Math.min(...acrossValues);
    if (width * height < best[0] * best[1]) best = [Math.min(width, height), Math.max(width, height)];
  }
  return best;
}

function gapToNearestNeighbour(buildingIndex: number): number {
  const outline = outlines[buildingIndex];
  let nearest = Infinity;
  for (const corner of outline) {
    for (const edge of edgesNear(corner, 15)) {
      if (edge.buildingIndex === buildingIndex) continue;
      if (isInsidePolygon(corner.x, corner.z, outlines[edge.buildingIndex])) return 0;
      nearest = Math.min(nearest, distanceToSegment(corner.x, corner.z, edge.start, edge.end));
    }
  }
  return nearest;
}

const frontages: number[] = [];
const depths: number[] = [];
const footprints: number[] = [];
const gaps: number[] = [];
outlines.forEach((outline, buildingIndex) => {
  const centre = { x: outline.reduce((sum, point) => sum + point.x, 0) / outline.length, z: outline.reduce((sum, point) => sum + point.z, 0) / outline.length };
  if (!isInFocus(centre)) return;
  const [frontage, depth] = rectangleSides(outline);
  frontages.push(frontage);
  depths.push(depth);
  footprints.push(polygonArea(outline));
  const gap = gapToNearestNeighbour(buildingIndex);
  if (Number.isFinite(gap)) gaps.push(gap);
});

const focusRoadIds = new Set(roads.filter((road) => road.points.some(isInFocus)).map((road) => road.id));
const focusWidthsByKind = new Map<string, number[]>();
for (const measured of measuredRoads) {
  if (!focusRoadIds.has(measured.osmWayId)) continue;
  const kind = roads.find((road) => road.id === measured.osmWayId)!.kind;
  focusWidthsByKind.set(kind, [...(focusWidthsByKind.get(kind) ?? []), measured.widthMetres]);
}

const survey: AreaSurvey = {
  $schema: './schemas/area-survey.schema.json',
  note: 'Written by npm run map:survey from the satellite-traced outlines (Overture) in the focus area of map-area.json; do not edit by hand.',
  surveyedAt: new Date().toISOString(),
  area: { south: focus.south, west: focus.west, north: focus.north, east: focus.east },
  buildingsSurveyed: frontages.length,
  frontageMetres: spreadOf(frontages),
  depthMetres: spreadOf(depths),
  footprintSquareMetres: spreadOf(footprints),
  gapToNeighbourMetres: spreadOf(gaps),
  shareAttached: roundToDecimetre((gaps.filter((gap) => gap < 0.5).length / Math.max(1, gaps.length)) * 100) / 100,
  roadWidthsMetres: Object.fromEntries([...focusWidthsByKind].map(([kind, widths]) => [kind, spreadOf(widths)])),
};
await writeFile(DATA_FILES.areaSurvey, `${JSON.stringify(survey, null, 2)}\n`);

console.log(`Road widths measured for ${measuredRoads.length} of ${roads.length} roads → ${DATA_FILES.measuredRoadWidths}`);
console.log(`  ${roadsWithStretches} of them change width along their length and are cut into stretches`);
console.log(`  ${galisMeasuredTooWideToBelieve} galis measured wider than ${measurement.widestGaliBelievedMetres.metres} m and are not believed: they keep the guess for their road type`);
console.log(`Road points moved to the middle of their gap: ${movedPoints.length} → ${DATA_FILES.measuredRoadPositions}`);
console.log(`  looks across a road more than ${OFF_MIDDLE_WORTH_COUNTING_METRES} m off the middle: ${Math.round(offMiddleBefore * 100)}% before, ${Math.round(offMiddleAfter * 100)}% after`);
console.log(`Focus area: ${survey.buildingsSurveyed} satellite-traced buildings surveyed → ${DATA_FILES.areaSurvey}`);
console.log('  frontage m', survey.frontageMetres);
console.log('  depth m   ', survey.depthMetres);
console.log('  size m²   ', survey.footprintSquareMetres);
console.log('  gap m     ', survey.gapToNeighbourMetres, `· attached: ${Math.round(survey.shareAttached * 100)}%`);
console.log('  road widths in focus area by kind', survey.roadWidthsMetres);
