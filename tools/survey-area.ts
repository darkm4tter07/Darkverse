// Measures the real layout from the satellite-traced building outlines, and saves the
// results as data the map builder uses.
//
//   npm run map:survey      (then npm run map:build to use the results)
//
// Writes:
//   data/reality/measured-road-widths.json  every gali's width = gap between the building
//                                           fronts on its two sides (used by map:build)
//   data/reality/area-survey.json           frontage, depth, size and gaps of the houses
//                                           in the focus area (to tune generation-rules.json)
//
// Hand corrections in data/reality/roads.json still win over measured widths.

import { writeFile } from 'node:fs/promises';
import { generationRules, mapArea } from '../src/config/worldConfig';
import type { AreaSurvey, MeasuredRoadWidths } from '../src/schema/realitySchemas';
import { toWorld, type WorldPoint } from '../src/world/projection';
import { DATA_FILES, readJson } from './dataFiles';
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
// 1. Road widths: the gap between building fronts on both sides of each gali
// ---------------------------------------------------------------------------

const measuredRoads: MeasuredRoadWidths['roads'] = [];
const measuredWidthsByKind = new Map<string, number[]>();

for (const road of roads) {
  const frontToFrontGaps: number[] = [];
  for (let index = 0; index < road.points.length - 1; index++) {
    const start = road.points[index];
    const end = road.points[index + 1];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (length === 0) continue;
    const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
    const sideways = { x: -along.z, z: along.x };
    for (let distance = measurement.sampleEveryMetres / 2; distance < length; distance += measurement.sampleEveryMetres) {
      const origin = { x: start.x + along.x * distance, z: start.z + along.z * distance };
      // OSM's centre line sometimes runs through a house; such a spot can't be measured.
      if (isInsideAnyBuilding(origin)) continue;
      const left = distanceToFirstBuilding(origin, sideways, measurement.lookSidewaysUpToMetres);
      const right = distanceToFirstBuilding(origin, { x: -sideways.x, z: -sideways.z }, measurement.lookSidewaysUpToMetres);
      if (Number.isFinite(left) && Number.isFinite(right)) frontToFrontGaps.push(left + right);
    }
  }
  if (frontToFrontGaps.length < measurement.minimumSamples) continue;

  // Missing houses only ever make a gap look wider, so a low percentile is the honest width.
  const frontToFront = percentile([...frontToFrontGaps].sort((first, second) => first - second), measurement.percentile);
  const roadOnly = frontToFront - generationRules.gapBetweenRoadAndHouseMetres * 2;
  const widthMetres = roundToDecimetre(Math.min(measurement.widthMetres.max, Math.max(measurement.widthMetres.min, roadOnly)));
  measuredRoads.push({ osmWayId: road.id, widthMetres, samples: frontToFrontGaps.length });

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
console.log(`Focus area: ${survey.buildingsSurveyed} satellite-traced buildings surveyed → ${DATA_FILES.areaSurvey}`);
console.log('  frontage m', survey.frontageMetres);
console.log('  depth m   ', survey.depthMetres);
console.log('  size m²   ', survey.footprintSquareMetres);
console.log('  gap m     ', survey.gapToNeighbourMetres, `· attached: ${Math.round(survey.shareAttached * 100)}%`);
console.log('  road widths in focus area by kind', survey.roadWidthsMetres);
