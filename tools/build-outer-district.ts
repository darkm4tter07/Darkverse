// Works out one district of the city round the detailed map: its tiles and what the game reads of it ahead (public/outer/).
// build-outer-area.ts runs it for every district, each in a process of its own, for all of the city does not fit into memory:
//
//   tsx tools/build-outer-district.ts 0_0
//
// Nothing here is corrected by hand: outlines and roads are taken as the data has them, houses are kept off the roads,
// and what the data does not say (floors, shops, poles, parked vehicles) is picked by the rules in
// data/config/generation-rules.json. What lies on the detailed map is left out, but for how it looks from afar.
//
// It looks some way beyond the border of its district, and all it makes there comes out as the next district makes it:
// every guess hangs on the place it is made for. Only what lies inside is written.
//
// Map data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation (ODbL).

import { createReadStream, existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { buildingStyles, generationRules, landmarks as landmarkRules, mapArea } from '../src/config/worldConfig';
import { chunkSchema, manifestSchema, walkingNetworkSchema, type Flyover, type RoadPiece, type Terrain, type WalkingNetwork } from '../src/schema/mapOutputSchemas';
import { outerDistrictSchema, outerTileSchema, type OuterChunk, type OuterOverview, type OuterTile, type PackedNet } from '../src/schema/outerSchemas';
import { boxAlongLongestWall } from '../src/world/houseBoxes';
import { boxAround, centreOf, clipToConvexWindow, distanceToSegment, flatten, isConvex, isInsidePolygon, overlapArea, nearestPointOnSegment, pointsFromFlat, polygonArea, rectangle, roundToDecimetre, withPointsEvery } from '../src/world/geometry';
import { compassHeading, rampWallsAt } from '../src/world/flyoverShape';
import { lanesFor } from '../src/world/lanes';
import { cellsPerTileSide, coverKindNumber, NO_TREE, packCover, treeOfCell } from '../src/world/groundCover';
import { HeightNet } from '../src/world/heightNet';
import { mostFloorsOn } from '../src/world/houseLooks';
import type { Bounds } from '../src/world/mapBounds';
import { chunkKeyAt, toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { boxOfDistrict, cornerOfTile, packLine, tileKeyAt, tileKeyOfChunk, tileSizeMetres, toDecimetres } from '../src/world/outerPlaces';
import { SeededRandom } from '../src/world/seededRandom';
import { directionOfHeading } from '../src/world/viewAngles';
import { Waterways, type WaterOfLand } from '../src/world/waterways';
import type { PackedLandCover } from './download-landcover';
import type { LonLatLine, OuterAreaSource } from './download-outer-area';
import type { OuterWay } from './download-outer-roads';
import type { RoadPointsSource } from './download-road-points';
import { DATA_FILES, readJson, readReality } from './dataFiles';
import { isTwisted, roadRectangle, trimOffRoads } from './houseOutlines';
import { estimateLand, partOfNet } from './landHeights';
import { cityBounds, districtOutputFile, doTouch, extractFile, inCity, isIn, isOnDistrictBorder, partFile, widened, type DistrictExtract, type DistrictPart } from './outerDistricts';
import { isBigger, isForFeet, isOneWay, isRealRoad, isYes, roadsAmong, typeOfRoad, wayLine } from './outerRoadWidths';
import { parkedVehicleCorners, pickParkedColour, pickParkedModel } from './parking';
import { OuterRoadside, type PlacedThing } from './outerRoadside';
import { buildOuterTraffic, packTraffic, type DrivenRoad, type MarkedSpot } from './outerTraffic';
import { workOutHeights } from './roadHeights';
import type { OuterPlacesSource } from './download-outer-places';
import { landmarksOf, mastsBeside, metroStationsOn, entrancesOf, powerLines, tracksOnGround, type MetroLine, type Placed } from './outerLandmarks';
import { metroMiddleLines } from './metroLines';
import { colourOfLine } from './trainPaths';
import { groundOfHall, groundOfPlatform, railwayStationsOf, squareOfHall } from './railwayStations';
import { RoadSegments } from './roadSegments';
import { knownLanes, speedKmhOf } from './roadTags';
import { walkAlong } from './walkAlong';

const rules = generationRules;
const outerRules = rules.outerArea;
type RoadKind = RoadPiece['kind'];
const districtKey = process.argv[2];
const extract = (await readJson(extractFile(districtKey))) as DistrictExtract;
const manifest = manifestSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/manifest.json`));

const worldLine = (line: LonLatLine): WorldPoint[] => line.map(([lon, lat]) => toWorld(lat, lon));
/** A ring says its first corner twice. */
const worldOutline = (ring: LonLatLine): WorldPoint[] => worldLine(ring.slice(0, -1));

/** What is written. */
const own = inCity(boxOfDistrict(districtKey));
const isOwn = (spot: WorldPoint) => isIn(own, spot);
/** What is worked out whole, so that everything inside the border has its neighbours. */
const WORKED_OUT_BEYOND_METRES = 256;
const bounds = inCity(widened(own, WORKED_OUT_BEYOND_METRES));
/** Roads and railways are looked at this far: what happens to a road here may be decided some way off. */
const nearBounds = inCity(widened(own, mapArea.outerArea.districtMarginMetres));
const isOuter = (spot: WorldPoint) => isIn(bounds, spot) && !isIn(manifest.bounds, spot);
/** Whether the detailed map lies in it. */
const isHome = doTouch(manifest.bounds, own);
const chunkKeysOfDetailedMap = isHome ? manifest.chunkKeys : [];

const source: OuterAreaSource = { release: '', buildings: [], roads: [], areas: [], waterLines: [] };
const districtFile = `${DATA_FILES.outerAreaFolder}/${districtKey}.ndjson`;
if (existsSync(districtFile)) {
  for await (const text of createInterface({ input: createReadStream(districtFile) })) {
    const [what, thing] = JSON.parse(text);
    // By far the most are houses, and those beyond the border are of no use to anybody.
    if (what === 'buildings' && !isIn(bounds, toWorld(thing.outline[0][1], thing.outline[0][0]))) continue;
    source[what as 'buildings'].push(thing);
  }
}

const NO_ROADS: WalkingNetwork = { points: [], links: [], linkHalfWidths: [], linkClearHalfWidths: [], flyoverLinks: [], linkKinds: [], oneWayLinks: [], linkSpeedsKmh: [], linkLanes: [], signals: [], zebras: [] };
const detailedNetwork = isHome ? walkingNetworkSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/walking-network.json`)) : NO_ROADS;
/** The roads of the detailed map as drawn, and as people and traffic know them: those end at the last point the data has inside it. */
const [drawnOnDetailedMap, linkedOnDetailedMap] = [new RoadSegments(), new RoadSegments()];
const detailedHouses: Array<ReturnType<typeof boxAround> & { outline: WorldPoint[] }> = [];
for (const chunkKey of chunkKeysOfDetailedMap) {
  const { roads: roadsOfChunk, buildings } = chunkSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/${chunkKey}.json`));
  for (const { osmWayId, points, widthMetres } of roadsOfChunk) drawnOnDetailedMap.addRoad(osmWayId, pointsFromFlat(points), widthMetres / 2);
  for (const { footprint } of buildings) detailedHouses.push({ outline: pointsFromFlat(footprint), ...boxAround(pointsFromFlat(footprint)) });
}
detailedNetwork.linkHalfWidths.forEach((halfWidth, link) => {
  const ends = [0, 1].map((end) => detailedNetwork.links[link * 2 + end]).map((point) => ({ x: detailedNetwork.points[point * 2], z: detailedNetwork.points[point * 2 + 1] }));
  linkedOnDetailedMap.addRoad(link, ends, halfWidth);
});
/** Some roads of the detailed map stop a little before its border: what is missing up to there is drawn with the outer map. */
function isMissingAtTheBorder(spot: WorldPoint): boolean {
  const { minX, maxX, minZ, maxZ } = manifest.bounds;
  const toBorderMetres = Math.min(spot.x - minX, maxX - spot.x, spot.z - minZ, maxZ - spot.z);
  return toBorderMetres >= 0 && toBorderMetres < outerRules.trafficNetwork.closesGapsWithinMetres && !drawnOnDetailedMap.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth);
}
const isDrawnHere = (spot: WorldPoint) => isOuter(spot) || isMissingAtTheBorder(spot);
/** Where the detailed map has put a house in the gap, the road ends at the border: drawn, it would lead into a wall. */
const LOOK_FOR_HOUSES_EVERY_METRES = 1;
const runsIntoDetailedHouse = (start: WorldPoint, end: WorldPoint) =>
  !isOuter(halfway(start, end)) && withPointsEvery([start, end], LOOK_FOR_HOUSES_EVERY_METRES).some((spot) => detailedHouses.some((house) => isIn(house, spot) && isInsidePolygon(spot.x, spot.z, house.outline)));

const tiles = new Map<string, OuterTile>();
function tileFor(tileKey: string): OuterTile {
  let tile = tiles.get(tileKey);
  if (!tile) tiles.set(tileKey, (tile = { key: tileKey, roadNames: [], vehicleTypes: [], colours: [], thingKinds: [], cover: '', tracks: [], platforms: [], railwayStations: [], landmarkKinds: [], landmarks: [], cables: [], waysAcross: [], names: [], areas: [], waterLines: [], chunks: [] }));
  return tile;
}
const chunks = new Map<string, OuterChunk>();
function chunkAt({ x, z }: WorldPoint): { chunk: OuterChunk; tile: OuterTile; corner: WorldPoint } {
  const key = chunkKeyAt(x, z);
  const tile = tileFor(tileKeyOfChunk(key));
  let chunk = chunks.get(key);
  if (!chunk) {
    chunks.set(key, (chunk = { key, houses: [], detailedHouses: [], roads: [], rampWalls: [], poles: [], parked: [], kerbs: [], speedBreakers: [], things: [], boards: [] }));
    tile.chunks.push(chunk);
  }
  return { chunk, tile, corner: cornerOfTile(tile.key) };
}
/** A word's number in a tile's list; it is added if it is new. */
function numberIn(list: string[], word: string): number {
  if (!list.includes(word)) list.push(word);
  return list.indexOf(word);
}

const halfway = (one: WorldPoint, other: WorldPoint): WorldPoint => ({ x: (one.x + other.x) / 2, z: (one.z + other.z) / 2 });

/** Every edge of a chunk between two places. */
const chunkEdgesBetween = (from: number, to: number): number[] => {
  const [first, last] = [Math.ceil(Math.min(from, to) / mapArea.chunkSizeMetres), Math.floor(Math.max(from, to) / mapArea.chunkSizeMetres)];
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => (first + index) * mapArea.chunkSizeMetres);
};

/**
 * A line with a point more wherever it crosses the border of the detailed map, where the two maps' roads and water meet,
 * or the edge of a chunk: a long bridge would otherwise belong to the chunk of its middle and be missing at its ends.
 */
function cutAtBorders(line: WorldPoint[]): WorldPoint[] {
  const { minX, maxX, minZ, maxZ } = manifest.bounds;
  return line.flatMap((start, index) => {
    const end = line[index + 1];
    if (!end) return [start];
    const shares = [
      ...[minX, maxX, ...chunkEdgesBetween(start.x, end.x)].map((x) => (x - start.x) / (end.x - start.x)),
      ...[minZ, maxZ, ...chunkEdgesBetween(start.z, end.z)].map((z) => (z - start.z) / (end.z - start.z)),
    ];
    const crossings = shares.filter((share) => share > 0 && share < 1).sort((one, other) => one - other);
    return [start, ...crossings.map((share) => ({ x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share }))];
  });
}

/** For the flat map of the whole city: what begins in this district. */
const overview: OuterOverview = { roads: [], areas: [], waterLines: [] };
/** Leaves out points that hardly bend the line: seen on a map of the whole city nobody misses them. */
function withoutSmallBends(line: WorldPoint[]): WorldPoint[] {
  if (line.length < 3) return line;
  const [start, end] = [line[0], line.at(-1)!];
  const metresOff = line.map(({ x, z }) => distanceToSegment(x, z, start, end));
  const furthest = metresOff.indexOf(Math.max(...metresOff));
  if (metresOff[furthest] < outerRules.overview.bendMetres) return [start, end];
  return [...withoutSmallBends(line.slice(0, furthest + 1)), ...withoutSmallBends(line.slice(furthest)).slice(1)];
}
const mapCentre = { x: 0, z: 0 };
/** Whether a thing that may cross many districts counts as one of this: where it first comes into the city it does. */
const beginsHere = (line: WorldPoint[]) => {
  const first = line.find((point) => isIn(cityBounds, point));
  return first !== undefined && isOwn(first);
};

// ---- The land and the water in it ----

const { terrain, waterLevels, radarHeightAt } = await estimateLand(nearBounds);
const packNet = ({ heightsMetres, ...net }: Terrain): PackedNet => ({ ...net, heights: heightsMetres.map((heightMetres, index) => Math.round(heightMetres * 10) - Math.round((heightsMetres[index - 1] ?? 0) * 10)) });
/** The places everybody knows, and the ground each covers: no made-up house and no tree there. */
const famousPlaces = landmarkRules.famousPlaces.places
  .map(({ kind, lat, lon, headingDegrees, groundMetres }) => ({ kind, ...toWorld(lat, lon), headingDegrees, groundMetres }))
  .map((place) => ({ ...place, ground: rectangle(place, place.headingDegrees, ...place.groundMetres) }))
  .filter(({ ground }) => ground.some(isOuter));
// Their pools are built with them (data/famous/), not dug into the land.
source.areas = source.areas.filter(({ kind, outline }) => kind !== 'water' || !famousPlaces.some(({ ground }) => isInsidePolygon(centreOf(worldOutline(outline)).x, centreOf(worldOutline(outline)).z, ground)));
source.waterLines = source.waterLines.filter(({ line }) => {
  const { x, z } = worldLine(line)[Math.floor(line.length / 2)];
  return !famousPlaces.some(({ ground }) => isInsidePolygon(x, z, ground));
});
const waterOutlines = source.areas.filter(({ kind }) => kind === 'water').map(({ outline }) => worldOutline(outline));

interface WaterLine {
  widthMetres: number;
  /** From bank to bank. */
  cutMetres: number;
  isNala: boolean;
  line: WorldPoint[];
}
const waterLines = source.waterLines.flatMap(({ class: kind, name, line }): WaterLine[] => {
  // A canal that runs on from the detailed map stays as wide and as dirty as it is there.
  const onDetailedMap = manifest.waterLines.find((waterLine) => name && waterLine.name === name);
  const widthMetres = onDetailedMap?.widthMetres ?? outerRules.waterWidthsMetres[kind];
  if (widthMetres === undefined) return [];
  // Its banks lie outside its water, as they do there; those of all other water are a part of its width.
  const banksBesideMetres = onDetailedMap?.isNala ? (manifest.nala?.bankWidthMetres ?? 0) : 0;
  return [{ widthMetres, cutMetres: widthMetres + banksBesideMetres * 2, isNala: onDetailedMap?.isNala ?? outerRules.nalaKinds.includes(kind), line: worldLine(line) }];
});
/** Points at each end of the dug nala that the canal beyond it reaches into: more than its hole is shorter (nalaShape.ts), so the two meet without a gap. */
const CANAL_REACHES_IN_POINTS = 6;
const dugNala = pointsFromFlat(manifest.nala?.centreLine ?? []).slice(CANAL_REACHES_IN_POINTS, -CANAL_REACHES_IN_POINTS);
/** The nala of the detailed map is dug on some way beyond it; and where the data has a canal's outline as well, the line down its middle is of no use. */
const isShapedAlready = (spot: WorldPoint) =>
  dugNala.slice(1).some((end, index) => distanceToSegment(spot.x, spot.z, dugNala[index], end) < SAME_WATER_METRES) || waterOutlines.some((outline) => isInsidePolygon(spot.x, spot.z, outline));
const SAME_WATER_METRES = 5;
const waterLinesToCut = waterLines.flatMap(({ line, ...looks }): WaterLine[] => {
  const pieces: WorldPoint[][] = [[]];
  for (const point of withPointsEvery(line, SAME_WATER_METRES)) {
    if (!isIn(nearBounds, point) || isShapedAlready(point)) pieces.push([]);
    else pieces.at(-1)!.push(point);
  }
  return pieces.filter((piece) => piece.length > 1).map((piece) => ({ ...looks, line: withoutStraightPoints(piece) }));
});
const land: WaterOfLand = {
  water: waterOutlines.map((outline) => ({ outline: packLine(outline, mapCentre) })),
  waterLines: waterLinesToCut.map(({ line, cutMetres, isNala }) => ({ width: toDecimetres(cutMetres), ...(isNala ? { isNala: true } : {}), line: packLine(line, mapCentre) })),
  causeways: [],
};
const landNet = new HeightNet(terrain);
const waterways = new Waterways(landNet, new HeightNet(waterLevels), manifest.nala);
waterways.join(land);
/** Water belongs to every district it touches; a little beyond the border too, so that nothing ends right there. */
const WATER_BEYOND_METRES = 100;
const waterBox = widened(own, WATER_BEYOND_METRES);
const toCentimetres = (metres: number) => Math.round(metres * 100);
/** The same water as the game reads it: only what is here, and how high it stands, for the game does not know the land beyond the district. */
const waterForGame = {
  water: waterOutlines.filter((outline) => doTouch(boxAround(outline), waterBox)).map((outline) => {
    const levelMetres = waterways.pondLevel(outline);
    return { outline: packLine(outline, mapCentre), ...(levelMetres === undefined ? {} : { level: toCentimetres(levelMetres) }) };
  }),
  waterLines: waterways.workedOutLines.flatMap(({ points, levelsMetres }, number) => {
    const { width, isNala } = land.waterLines[number];
    const pieces: number[][] = [];
    points.slice(1).forEach((end, index) => {
      if (!isIn(waterBox, points[index]) && !isIn(waterBox, end)) return;
      if (pieces.at(-1)?.at(-1) !== index) pieces.push([index]);
      pieces.at(-1)!.push(index + 1);
    });
    return pieces.map((piece) => ({ width, ...(isNala ? { isNala } : {}), line: packLine(piece.map((index) => points[index]), mapCentre), levels: piece.map((index) => toCentimetres(levelsMetres[index])) }));
  }),
};
const dryLandAt = ({ x, z }: WorldPoint) => landNet.at(x, z);
const isInWater = (spot: WorldPoint) => waterways.at(spot.x, spot.z, dryLandAt(spot)) !== null;
/** How far the bed of a canal or river lies below the land beside it, 0 on dry land. */
const cutMetresAt = (spot: WorldPoint) => dryLandAt(spot) - (waterways.at(spot.x, spot.z, dryLandAt(spot))?.bedMetres ?? dryLandAt(spot));

// ---- Roads ----

/** On screen everything is in English, and a mere number is not what people call a road. */
const readableName = (name: string | null) => (name && /^[\x20-\x7e–’]+$/.test(name) && /[A-Za-z]{2}/.test(name) ? name : null);

/** A road of either source, as this map has it. */
interface OuterRoad {
  number: number;
  name: string | null;
  kind: RoadKind;
  widthMetres: number;
  /** How many are painted on it. */
  lanes?: number;
  isOneWay?: boolean;
  line: WorldPoint[];
  /** How high it stands above the ground at each point; left out = on the ground all along. */
  heights?: number[];
  /** A street people live on. */
  hasHousesAlongside?: boolean;
}

const osmWaysNear = extract.ways;
const reality = await readReality();
const { flyovers: flyoverRules } = outerRules;
const osmWays = roadsAmong(osmWaysNear);
const widthOfWay = new Map(extract.widths);

// Small roads from Overture. It marks a whole road as a bridge if only a part of it is one; that part comes from OpenStreetMap.
const smallBridges = new RoadSegments();
for (const way of osmWays) if (!isBigger(way.tags.highway)) smallBridges.addRoad(way.id, wayLine(way), 0);
const isOnSmallBridge = (spot: WorldPoint) => smallBridges.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < 0.5);
const PATHS_END_WITHIN_METRES = 3;
const isPathOfFamousPlace = (line: WorldPoint[]) =>
  famousPlaces.some(({ ground }) => line.some((start, index) => isInsidePolygon(start.x, start.z, ground) || (index > 0 && isInsidePolygon(halfway(start, line[index - 1]).x, halfway(start, line[index - 1]).z, ground))));
const smallRoads = source.roads
  .filter((road) => isRealRoad(road.class) && !isBigger(road.class) && !(isForFeet(road.class) && (road.isBridge || road.isTunnel)))
  .flatMap((road) => {
    // Famous places have paths of their own (data/famous/): those of the map end at their ground.
    const line = isPathOfFamousPlace(worldLine(road.line)) ? withPointsEvery(worldLine(road.line), PATHS_END_WITHIN_METRES) : worldLine(road.line);
    const type = typeOfRoad(road.class);
    const pieces: WorldPoint[][] = [[line[0]]];
    line.slice(1).forEach((point, index) => {
      if (isOnSmallBridge(halfway(line[index], point)) || isPathOfFamousPlace([halfway(line[index], point)])) pieces.push([point]);
      else pieces.at(-1)!.push(point);
    });
    return pieces.filter((piece) => piece.length > 1).map((piece) => ({ name: readableName(road.name), kind: type.kind, widthMetres: type.widthMetres, line: piece, hasHousesAlongside: type.housesAlongside && type.kind === 'gali' }));
  });

// The flyovers of the detailed map go on outside it with the heights they have there.
const detailedFlyovers = manifest.flyovers.map((flyover) => ({ ...flyover, line: pointsFromFlat(flyover.centreLine) }));
const detailedFlyoverIds = new Set(reality.flyovers.map(({ osmWayId }) => Math.abs(osmWayId)));
function heightOnDetailedFlyover(spot: WorldPoint): number | null {
  const STILL_ON_IT_METRES = 4;
  let [nearestMetres, heightMetres]: [number, number | null] = [STILL_ON_IT_METRES, null];
  for (const { line, heightsMetres } of detailedFlyovers) {
    line.slice(0, -1).forEach((start, index) => {
      const end = line[index + 1];
      const metres = distanceToSegment(spot.x, spot.z, start, end);
      if (metres >= nearestMetres) return;
      const share = Math.min(1, Math.hypot(spot.x - start.x, spot.z - start.z) / Math.hypot(end.x - start.x, end.z - start.z));
      [nearestMetres, heightMetres] = [metres, heightsMetres[index] + (heightsMetres[index + 1] - heightsMetres[index]) * share];
    });
  }
  return heightMetres;
}

const levelOf = ({ tags }: OuterWay) => (isYes(tags.bridge) ? Math.max(1, Number.parseInt(tags.layer ?? '', 10) || 1) : 0);
const biggerRoads = osmWays.map((way) => {
  const line = withPointsEvery(wayLine(way), flyoverRules.pointEveryMetres);
  const knownHeights = detailedFlyoverIds.has(way.id) ? line.map((point) => heightOnDetailedFlyover(point) ?? 0) : undefined;
  const { kind } = typeOfRoad(way.tags.highway);
  const widthMetres = widthOfWay.get(way.id)!;
  return { way, line, knownHeights, name: readableName(way.tags['name:en'] ?? way.tags.name ?? null), kind, widthMetres, lanes: lanesFor(kind, widthMetres, isOneWay(way.tags), knownLanes(way.tags)) };
});
const railways = osmWaysNear.filter(({ tags }) => tags.railway === 'rail' && !isYes(tags.bridge) && !isYes(tags.tunnel));
const RAILWAY_HALF_WIDTH_METRES = 2.5;
const FIRST_SMALL_ROAD_ID = 1;
const heightsByLine = workOutHeights([
  ...biggerRoads.map(({ way, line, knownHeights, widthMetres }) => ({ id: -way.id, line, level: levelOf(way), halfWidth: widthMetres / 2, ...(knownHeights ? { knownHeights } : {}) })),
  ...railways.map((way) => ({ id: -way.id, line: withPointsEvery(wayLine(way), flyoverRules.pointEveryMetres), level: 0, halfWidth: RAILWAY_HALF_WIDTH_METRES, isRailway: true })),
  ...smallRoads.map(({ line, widthMetres }, index) => ({ id: FIRST_SMALL_ROAD_ID + index, line: withPointsEvery(line, flyoverRules.pointEveryMetres), level: 0, halfWidth: widthMetres / 2 })),
], dryLandAt, isInWater);

const roads: OuterRoad[] = [
  // What the detailed map draws of its flyovers, inside it and outside, it draws itself.
  ...biggerRoads.filter(({ way }) => !detailedFlyoverIds.has(way.id)).map(({ way, line, name, kind, widthMetres, lanes }) => ({ name, kind, widthMetres, lanes, isOneWay: isOneWay(way.tags), line, heights: heightsByLine.get(-way.id)! })),
  ...smallRoads.map(({ line, ...road }, index) => ({ ...road, line: withPointsEvery(line, flyoverRules.pointEveryMetres), heights: heightsByLine.get(FIRST_SMALL_ROAD_ID + index)! })),
].map((road, number) => {
  const isRaised = road.heights.some((metres) => metres >= flyoverRules.raisedFromMetres);
  // On level ground the points in between are of no use, and would make the files bigger.
  if (!isRaised) return { ...road, number, heights: undefined, line: cutAtBorders(withoutStraightPoints(road.line)) };
  return { ...road, number, line: road.line, heights: road.heights };
});
/** Leaves out points that lie on the straight line between their neighbours. */
function withoutStraightPoints(line: WorldPoint[]): WorldPoint[] {
  const kept = [line[0]];
  for (let index = 1; index + 1 < line.length; index++) if (distanceToSegment(line[index].x, line[index].z, kept.at(-1)!, line[index + 1]) > 0.05) kept.push(line[index]);
  return [...kept, line.at(-1)!];
}
const roadByNumber = new Map(roads.map((road) => [road.number, road]));
const roadSegments = new RoadSegments();
/** Stands for the number of a road, for those only the detailed map knows. */
const DETAILED_FLYOVER = -1;
/** Only the parts that stand above the ground. */
const raisedSegments = new RoadSegments();

const flyovers: Flyover[] = [];
const isRaisedAt = (road: OuterRoad, index: number) => Boolean(road.heights) && Math.max(road.heights![index], road.heights![index + 1]) >= flyoverRules.raisedFromMetres;
for (const road of roads) {
  roadSegments.addRoad(road.number, road.line, road.widthMetres / 2);
  road.line.slice(0, -1).forEach((start, index) => {
    if (isRaisedAt(road, index)) raisedSegments.addRoad(road.number, [start, road.line[index + 1]], road.widthMetres / 2);
  });
}
for (const { centreLine, halfWidthMetres } of manifest.flyovers) raisedSegments.addRoad(DETAILED_FLYOVER, pointsFromFlat(centreLine), halfWidthMetres);
const isUnderOrOnFlyover = (spot: WorldPoint, marginMetres = 1) => raisedSegments.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth + marginMetres);

/** Where a pillar may stand: beside every road that passes underneath. */
const isClearForPillar = (spot: WorldPoint) =>
  !roadSegments.near(spot).some(({ wayId, start, end, halfWidth }) => {
    if (distanceToSegment(spot.x, spot.z, start, end) >= halfWidth + rules.flyovers.pillarClearOfRoadsMetres) return false;
    const { line, heights } = roadByNumber.get(wayId)!;
    return !heights || Math.max(heights[line.indexOf(start)], heights[line.indexOf(end)]) < rules.flyovers.solidBelowMetres;
  });
const roundToCentimetre = (metres: number) => Math.round(metres * 100) / 100;

const SAME_EDGE_METRES = 0.3;
/** One stretch above the ground as the game draws it, and what stands under and beside it. */
function addFlyover(roadNumber: number, name: string, line: WorldPoint[], heights: number[], widthMetres: number, lanes = 0): void {
  const heightAt = (metresAlong: number) => {
    let [metres, index] = [metresAlong, 0];
    const lengthOf = (piece: number) => Math.hypot(line[piece + 1].x - line[piece].x, line[piece + 1].z - line[piece].z);
    while (index + 2 < line.length && metres > lengthOf(index)) metres -= lengthOf(index++);
    return heights[index] + (heights[index + 1] - heights[index]) * Math.min(1, metres / (lengthOf(index) || 1));
  };
  const pillars: number[] = [];
  const { pillarsEveryMetres, solidBelowMetres } = rules.flyovers;
  walkAlong(line, pillarsEveryMetres / 2, () => pillarsEveryMetres, (point, direction, metresAlong) => {
    if (heightAt(metresAlong) + cutMetresAt(point) >= solidBelowMetres && isClearForPillar(point) && isOuter(point)) pillars.push(roundToDecimetre(point.x), roundToDecimetre(point.z), Math.round(compassHeading(direction)));
  });
  walkAlong(line, flyoverRules.pointEveryMetres / 2, () => flyoverRules.pointEveryMetres, (point, direction, metresAlong) => {
    const walls = rampWallsAt(point, direction, heightAt(metresAlong) + cutMetresAt(point), widthMetres / 2, flyoverRules.pointEveryMetres);
    for (let wall = 0; wall < walls.length; wall += 4) {
      const [x, z, headingDegrees, lengthMetres] = walls.slice(wall, wall + 4);
      // Where another road joins the ramp its side is open. The one it goes on as has its own edge along the same line: that stays shut.
      const isOpen = [-1 / 2, 0, 1 / 2].some((share) => {
        const spot = { x: x + direction.x * lengthMetres * share, z: z + direction.z * lengthMetres * share };
        return roadSegments.near(spot).some(({ start, end, halfWidth, wayId }) => wayId !== roadNumber && (roadByNumber.get(wayId)!.heights?.some((metres) => metres > 0) ?? false) && distanceToSegment(spot.x, spot.z, start, end) < halfWidth - SAME_EDGE_METRES);
      });
      if (!isOuter({ x, z }) || isOpen) continue;
      const { chunk, corner } = chunkAt({ x, z });
      chunk.rampWalls.push(toDecimetres(x - corner.x), toDecimetres(z - corner.z), headingDegrees, toDecimetres(lengthMetres));
    }
  });
  // Points that change neither the way nor the slope only cost memory.
  const kept = [0];
  for (let index = 1; index + 1 < line.length; index++) {
    const [before, next] = [kept.at(-1)!, index + 1];
    const share = Math.hypot(line[index].x - line[before].x, line[index].z - line[before].z) / Math.hypot(line[next].x - line[before].x, line[next].z - line[before].z);
    const isStraight = distanceToSegment(line[index].x, line[index].z, line[before], line[next]) < 0.08 && Math.abs(heights[before] + (heights[next] - heights[before]) * share - heights[index]) < 0.05;
    if (!isStraight || Math.hypot(line[next].x - line[before].x, line[next].z - line[before].z) > rules.flyovers.sampleEveryMetres * 2) kept.push(index);
  }
  kept.push(line.length - 1);
  flyovers.push({
    name,
    centreLine: flatten(kept.map((index) => line[index])).map(roundToDecimetre),
    heightsMetres: kept.map((index) => roundToCentimetre(Math.max(0, heights[index]))),
    halfWidthMetres: roundToCentimetre(widthMetres / 2),
    ...(lanes > 0 ? { lanes } : {}),
    pillars,
  });
}

// A road without a bridge that crosses water, or whose edge hangs over it, lies on a bank of earth there.
function addCauseways(line: WorldPoint[], widthMetres: number): void {
  let piece: WorldPoint[] = [];
  const finishPiece = () => {
    if (piece.length > 1 && doTouch(boxAround(piece), waterBox)) land.causeways.push({ width: toDecimetres(widthMetres), line: packLine(withoutStraightPoints(piece), mapCentre) });
    piece = [];
  };
  if (!doTouch(boxAround(line), waterBox)) return;
  const points = withPointsEvery(line, CAUSEWAY_STEP_METRES);
  points.slice(1).forEach((end, index) => {
    const start = points[index];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z) || 1;
    const across = { x: (-(end.z - start.z) / lengthMetres) * (widthMetres / 2), z: ((end.x - start.x) / lengthMetres) * (widthMetres / 2) };
    const isWet = [start, halfway(start, end), end].some(({ x, z }) => [0, 1, -1].some((side) => isInWater({ x: x + across.x * side, z: z + across.z * side })));
    if (!isWet) return finishPiece();
    if (piece.length === 0) piece.push(start);
    piece.push(end);
  });
  finishPiece();
}
const CAUSEWAY_STEP_METRES = 4;
for (const road of roads) {
  let onGround: WorldPoint[] = [];
  road.line.forEach((point, index) => {
    onGround.push(point);
    if (index + 1 < road.line.length && !isRaisedAt(road, index)) return;
    if (onGround.length > 1) addCauseways(onGround, road.widthMetres);
    onGround = [];
  });
}
for (const chunkKey of chunkKeysOfDetailedMap) {
  const chunk = chunkSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/${chunkKey}.json`));
  for (const road of chunk.roads) if (!road.isFlyover) addCauseways(pointsFromFlat(road.points), road.widthMetres);
}

let raisedMetres = 0;
for (const road of roads) {
  if (!road.heights) continue;
  let piece: number[] = [];
  let pieceMetres = 0;
  const finishPiece = () => {
    if (piece.length > 1) addFlyover(road.number, road.name ?? '', piece.map((index) => road.line[index]), piece.map((index) => road.heights![index]), road.widthMetres, road.lanes);
    [piece, pieceMetres] = [[], 0];
  };
  for (let index = 0; index + 1 < road.line.length; index++) {
    const [start, end] = [road.line[index], road.line[index + 1]];
    if (!isRaisedAt(road, index) || !isOuter(halfway(start, end)) || !isOwn(halfway(start, end))) {
      finishPiece();
      continue;
    }
    if (piece.length === 0) piece.push(index);
    piece.push(index + 1);
    pieceMetres += Math.hypot(end.x - start.x, end.z - start.z);
    raisedMetres += Math.hypot(end.x - start.x, end.z - start.z);
    if (pieceMetres >= flyoverRules.longestPieceMetres) finishPiece();
  }
  finishPiece();
}

/** The game draws the flyovers of the detailed map from its own files, but the part outside that map has to be on the flat maps too. */
const goingOnOutside: OuterRoad[] = biggerRoads.filter(({ way }) => detailedFlyoverIds.has(way.id)).map(({ line, name, kind, widthMetres, lanes }) => ({ number: DETAILED_FLYOVER, name, kind, widthMetres, lanes, line, heights: line.map(() => flyoverRules.raisedFromMetres) }));
for (const road of [...roads, ...goingOnOutside]) {
  const { kind, widthMetres, name, lanes } = road;
  if (outerRules.overview.roadKinds.includes(kind) && beginsHere(road.line)) {
    overview.roads.push({ kind, width: toDecimetres(widthMetres), ...(name ? { name } : {}), line: packLine(withoutSmallBends(road.line), mapCentre) });
  }
  // Runs of the same height kind, each cut at the borders of its own.
  const runs: Array<{ isRaised: boolean; line: WorldPoint[] }> = [];
  road.line.slice(0, -1).forEach((start, index) => {
    const isRaised = isRaisedAt(road, index);
    if (runs.at(-1)?.isRaised !== isRaised) runs.push({ isRaised, line: [start] });
    runs.at(-1)!.line.push(road.line[index + 1]);
  });
  for (const { isRaised, line: runLine } of runs) {
    const line = road.heights ? cutAtBorders(withoutStraightPoints(runLine)) : runLine;
    let piece: WorldPoint[] = [];
    const finishPiece = () => {
      if (piece.length < 2) return;
      const { chunk, tile, corner } = chunkAt(halfway(piece[0], piece[1]));
      chunk.roads.push({ kind, width: toDecimetres(widthMetres), ...(isRaised ? { isRaised: true } : {}), ...(name ? { name: numberIn(tile.roadNames, name) } : {}), ...(lanes ? { lanes } : {}), line: packLine(piece, corner) });
    };
    let keyBefore = '';
    for (let index = 0; index + 1 < line.length; index++) {
      const [start, end] = [line[index], line[index + 1]];
      const middle = halfway(start, end);
      const key = isDrawnHere(middle) && !runsIntoDetailedHouse(start, end) ? chunkKeyAt(middle.x, middle.z) : '';
      if (key !== keyBefore || key === '') {
        finishPiece();
        piece = key === '' ? [] : [start];
        keyBefore = key;
      }
      if (key !== '') piece.push(end);
    }
    finishPiece();
  }
}

// ---- Traffic, and what stands beside the bigger roads ----

const isRaisedHeight = (metres: number) => metres >= flyoverRules.raisedFromMetres;
const SAME_LINE_METRES = 1;
const drivenRoads = biggerRoads.map(({ way, line, name, kind, widthMetres, lanes }) => {
  const heights = heightsByLine.get(-way.id)!;
  const isBackwards = way.tags.oneway === '-1';
  // The detailed map's traffic knows this road up to its last point inside; from there on it belongs to the outer map.
  const corners = wayLine(way);
  const acrossTheBorder = corners.slice(1).flatMap((end, index) => (isOuter(corners[index]) !== isOuter(end) ? [[corners[index], end]] : []));
  const isOuterStretch = (spot: WorldPoint) =>
    (isOuter(spot) && isOwn(spot)) ||
    (acrossTheBorder.some(([start, end]) => distanceToSegment(spot.x, spot.z, start, end) < SAME_LINE_METRES) &&
      isIn(manifest.bounds, spot) &&
      !linkedOnDetailedMap.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < SAME_LINE_METRES));
  return { isOuterStretch, name, kind, widthMetres, lanes, speedKmh: speedKmhOf(way.tags), isOneWay: isOneWay(way.tags), line: isBackwards ? [...line].reverse() : line, heights: isBackwards ? [...heights].reverse() : heights };
});
const roadPoints = ((await readJson(DATA_FILES.roadPoints)) as RoadPointsSource).points
  .filter(({ id }) => !reality.pointsLeftOut.has(id))
  .map(({ lat, lon, tags }) => ({ ...toWorld(lat, lon), tags }))
  .filter((point) => isIn(nearBounds, point));
const pointsWith = (tag: string, ...values: string[]) => roadPoints.filter(({ tags }) => values.includes(tags[tag]));
const marks = pointsWith('highway', 'traffic_signals', 'crossing').map(({ x, z, tags }): MarkedSpot => {
  const onlyWay = tags['traffic_signals:direction'];
  return { x, z, kind: tags.highway === 'crossing' ? 'crossing' : 'signal', ...(onlyWay === 'forward' || onlyWay === 'backward' ? { onlyWay } : {}) };
});
const { network: trafficNetwork, deckLevels, meetsOthersAt, looseEnds } = buildOuterTraffic({
  detailed: detailedNetwork,
  roads: drivenRoads satisfies DrivenRoad[],
  marks,
  isRaised: isRaisedHeight,
  heightOnDetailedFlyover: (spot) => heightOnDetailedFlyover(spot) ?? 0,
  dryLandAt,
  isInDetailedMap: (spot) => isIn(manifest.bounds, spot),
  isOnDistrictBorder,
});

// ---- The metro line ----

// Both tracks share one deck: it runs down the middle between them.
// The short tracks on which trains change from one to the other are left out.
const metroTracks = osmWaysNear.filter(({ tags }) => tags.railway === 'subway' && isYes(tags.bridge) && !tags.service);
const metroDone = new RoadSegments();
for (const { centreLine, halfWidthMetres } of manifest.viaducts) metroDone.addRoad(0, pointsFromFlat(centreLine), halfWidthMetres);
const isMetroDone = (spot: WorldPoint) => metroDone.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < flyoverRules.metro.widthMetres / 4);
/** Where the metro has to go higher, because a flyover passes underneath. */
const metroPeaks: Array<WorldPoint & { metres: number }> = [];
const viaductLines: MetroLine[] = [];
for (const { id, line: middleLine } of metroMiddleLines(metroTracks)) {
  const pieces: MetroLine[] = [];
  let isGoingOn = false;
  middleLine.slice(0, -1).forEach((start, index) => {
    const end = middleLine[index + 1];
    const middle = halfway(start, end);
    if (!isIn(bounds, middle) || isMetroDone(middle)) return void (isGoingOn = false);
    const isSingleTrack = start.isAlone && end.isAlone;
    if (!isGoingOn || pieces.at(-1)!.isSingleTrack !== isSingleTrack) pieces.push({ line: [start], isSingleTrack });
    pieces.at(-1)!.line.push(end);
    isGoingOn = true;
  });
  for (const { line, isSingleTrack } of pieces) {
    metroDone.addRoad(id, line, flyoverRules.metro.widthMetres / 2);
    viaductLines.push({ line, isSingleTrack });
    for (const point of line) {
      for (const { wayId, start, end, halfWidth } of raisedSegments.near(point)) {
        const road = roadByNumber.get(wayId);
        if (!road?.heights || distanceToSegment(point.x, point.z, start, end) > halfWidth + flyoverRules.metro.widthMetres / 2) continue;
        const roadMetres = Math.max(road.heights[road.line.indexOf(start)] ?? 0, road.heights[road.line.indexOf(end)] ?? 0);
        if (roadMetres + flyoverRules.levelMetres > flyoverRules.metro.heightMetres) metroPeaks.push({ ...point, metres: roadMetres + flyoverRules.levelMetres });
      }
    }
  }
}
/** How high the deck of the metro lies above the ground. */
const metroDeckMetresAt = (point: WorldPoint) => Math.max(flyoverRules.metro.heightMetres, ...metroPeaks.map((peak) => peak.metres - Math.hypot(peak.x - point.x, peak.z - point.z) * flyoverRules.metro.slope));
/** The pieces of a line inside the border. */
function ownPiecesOf(line: WorldPoint[]): WorldPoint[][] {
  const pieces: WorldPoint[][] = [];
  let isGoingOn = false;
  line.slice(0, -1).forEach((start, index) => {
    const end = line[index + 1];
    if (!isOwn(halfway(start, end))) return void (isGoingOn = false);
    if (!isGoingOn) pieces.push([start]);
    pieces.at(-1)!.push(end);
    isGoingOn = true;
  });
  return pieces;
}
const viaducts = viaductLines.flatMap(({ line, isSingleTrack }) => ownPiecesOf(line).map((piece) => ({ line: piece, isSingleTrack }))).map(({ line, isSingleTrack }): Flyover => {
  const pillars: number[] = [];
  walkAlong(line, rules.flyovers.pillarsEveryMetres / 2, () => rules.flyovers.pillarsEveryMetres, (point, direction) => {
    if (isClearForPillar(point) && !isUnderOrOnFlyover(point)) pillars.push(roundToDecimetre(point.x), roundToDecimetre(point.z), Math.round(compassHeading(direction)));
  });
  return { name: 'Delhi Metro', centreLine: flatten(line).map(roundToDecimetre), heightsMetres: line.map((point) => roundToCentimetre(metroDeckMetresAt(point))), halfWidthMetres: (isSingleTrack ? flyoverRules.metro.singleTrackWidthMetres : flyoverRules.metro.widthMetres) / 2, pillars, ...(isSingleTrack ? { isSingleTrack } : {}) };
});

// ---- Railway tracks and metro stations ----

const osmPlaces = ((await readJson(DATA_FILES.outerPlaces)) as OuterPlacesSource).places;
const railTracks = tracksOnGround(osmWaysNear);
const trackSegmentsOnGround = new RoadSegments();
for (const { id, line } of railTracks) trackSegmentsOnGround.addRoad(id, line, landmarkRules.tracks.bed.footWidthMetres / 2);
const isOnTrack = (spot: WorldPoint, clearMetres = 0) => trackSegmentsOnGround.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth + clearMetres);
const isOnRoadOrTrack = (spot: WorldPoint, clearMetres: number) =>
  roadSegments.near(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + clearMetres) || isOnTrack(spot, clearMetres);
const allViaductLines: MetroLine[] = [...manifest.viaducts.map(({ centreLine }) => ({ line: pointsFromFlat(centreLine) })), ...viaductLines];
const metroNames = metroTracks.filter(({ tags }) => tags.name).map((track) => ({ name: track.tags.name, line: wayLine(track) }));
const lineColourAt = (spot: WorldPoint) => {
  const metresTo = (line: WorldPoint[]) => Math.min(...line.slice(1).map((end, index) => distanceToSegment(spot.x, spot.z, line[index], end)));
  return colourOfLine(metroNames.map(({ name, line }) => ({ name, metres: metresTo(line) })).sort((one, other) => one.metres - other.metres)[0]?.name);
};
const metroStations = metroStationsOn(osmPlaces, allViaductLines, lineColourAt, (spot) => isIn(bounds, spot));
const { lengthMetres: stationMetres, widthMetres: stationWidthMetres, hall } = landmarkRules.metroStations;
/** The ground under each station, as a piece of road: houses are cut off at it. */
const underStations = new RoadSegments();
const underHalls = new RoadSegments();
metroStations.forEach((station, number) => {
  const along = directionOfHeading(station.headingDegrees);
  const pieceOf = (metres: number) => [-1, 1].map((end) => ({ x: station.x + (along.x * end * metres) / 2, z: station.z + (along.z * end * metres) / 2 }));
  underStations.addRoad(number, pieceOf(stationMetres), stationWidthMetres / 2);
  underHalls.addRoad(number, pieceOf(hall.lengthMetres), stationWidthMetres / 2);
});
const isUnder = (what: RoadSegments, spot: WorldPoint) => what.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth);

const roadside = new OuterRoadside(drivenRoads, roadSegments, isOuter, isRaisedHeight, isUnderOrOnFlyover);
const placeThings = (things: PlacedThing[]) => {
  for (const { kind, x, z, headingDegrees } of things) {
    // Lamps and trees are higher than the floor of a station's hall.
    if (isUnder(underHalls, { x, z })) continue;
    const { chunk, tile, corner } = chunkAt({ x, z });
    chunk.things.push(numberIn(tile.thingKinds, kind), toDecimetres(x - corner.x), toDecimetres(z - corner.z), headingDegrees);
  }
};
const dividers = roadside.dividers();
for (const { x, z, headingDegrees, lengthMetres, widthMetres } of dividers.kerbs) {
  const { chunk, corner } = chunkAt({ x, z });
  chunk.kerbs.push(toDecimetres(x - corner.x), toDecimetres(z - corner.z), headingDegrees, toDecimetres(lengthMetres), toDecimetres(widthMetres));
}
const speedBreakers = roadside.speedBreakers(pointsWith('traffic_calming', 'bump', 'hump', 'table'));
for (const { x, z, headingDegrees, lengthMetres } of speedBreakers) {
  const { chunk, corner } = chunkAt({ x, z });
  chunk.speedBreakers.push(toDecimetres(x - corner.x), toDecimetres(z - corner.z), headingDegrees, toDecimetres(lengthMetres));
}
const { boards, posts } = roadside.directionBoards(trafficNetwork.signals);
for (const { x, z, headingDegrees, lines } of boards) {
  const { chunk, corner } = chunkAt({ x, z });
  chunk.boards.push({ lines, at: [toDecimetres(x - corner.x), toDecimetres(z - corner.z), headingDegrees] });
}
const petrolPumps = roadside.petrolPumps(pointsWith('amenity', 'fuel'));
for (const { along } of petrolPumps) {
  const { chunk, corner } = chunkAt(halfway(along[0], along[1]));
  chunk.roads.push({ kind: 'local', width: toDecimetres(outerRules.roadside.petrolPumps.depthMetres), line: packLine(along, corner) });
}
placeThings([...dividers.things, ...posts, ...petrolPumps.flatMap(({ things }) => things)]);

// ---- Houses ----

/** Every road, and what the detailed map's flyovers cover out here: no house stands through one. */
const surfacesNear = (spot: WorldPoint) => [...roadSegments.near(spot), ...underStations.near(spot), ...raisedSegments.near(spot).filter(({ wayId }) => wayId === DETAILED_FLYOVER)];
let trimmedOffRoads = 0;
let leftOutOnRoads = 0;
const houses = source.buildings.flatMap(({ outline: ring, floors, heightMetres }) => {
  const whole = worldOutline(ring);
  if (whole.length < 3 || !isOuter(centreOf(whole)) || polygonArea(whole) < outerRules.smallestHouseSquareMetres) return [];
  const LOOK_EVERY_METRES = 3;
  const roadsNear = new Set(
    whole.flatMap((corner, index) => {
      const next = whole[(index + 1) % whole.length];
      const lookCount = Math.ceil(Math.hypot(next.x - corner.x, next.z - corner.z) / LOOK_EVERY_METRES);
      return Array.from({ length: lookCount }, (_, look) => surfacesNear({ x: corner.x + ((next.x - corner.x) * look) / lookCount, z: corner.z + ((next.z - corner.z) * look) / lookCount })).flat();
    }),
  );
  const outline = trimOffRoads(whole, [...roadsNear], rules.gapBetweenRoadAndHouseMetres);
  if (outline !== whole) {
    if (outline.length < 3 || isTwisted(outline) || polygonArea(outline) < Math.max(outerRules.smallestHouseSquareMetres, polygonArea(whole) * rules.trimOffRoads.keepAtLeastShareOfGround)) {
      leftOutOnRoads++;
      return [];
    }
    trimmedOffRoads++;
  }
  return [{ outline, squareMetres: polygonArea(outline), floors: floors ?? (heightMetres ? Math.max(1, Math.round(heightMetres / 3)) : null) }];
});

// The data has some houses twice. The bigger outline stays.
const BUCKET_METRES = 40;
const keptByBucket = new Map<string, WorldPoint[][]>();
function bucketsOf(outline: WorldPoint[]): string[] {
  const [first, last] = [boxAround(outline)].flatMap(({ minX, maxX, minZ, maxZ }) => [[minX, minZ], [maxX, maxZ]]).map((corner) => corner.map((place) => Math.floor(place / BUCKET_METRES)));
  const buckets: string[] = [];
  for (let column = first[0]; column <= last[0]; column++) for (let row = first[1]; row <= last[1]; row++) buckets.push(`${column},${row}`);
  return buckets;
}
for (const { ground } of famousPlaces) for (const bucket of bucketsOf(ground)) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), ground]);
// The railway needs its ground too, before any house does.
const isFreeOfRoads = (outline: WorldPoint[]) => [...withPointsEvery([...outline, outline[0]], 2), centreOf(outline)].every((spot) => isOuter(spot) && !isInWater(spot) && !isUnderOrOnFlyover(spot) && !isUnder(underStations, spot) && !roadSegments.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth));
const isFreeOfFlyovers = (line: WorldPoint[]) => withPointsEvery(line, 2).every((spot) => isOuter(spot) && !isUnderOrOnFlyover(spot));
const { stations: railwayStations, leftOver: platformsLeftOver } = railwayStationsOf(osmPlaces, railTracks, (spot) => isIn(nearBounds, spot) && !isIn(manifest.bounds, spot), isFreeOfRoads, isFreeOfFlyovers, (spot, metres) => roadSegments.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth + metres));
const stationGrounds = railwayStations.flatMap(({ hall, platforms }) => [...(hall ? [groundOfHall(hall)] : []), ...platforms.flatMap(groundOfPlatform)]);
for (const ground of stationGrounds) for (const bucket of bucketsOf(ground)) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), ground]);
const stationSquares = railwayStations.flatMap(({ hall }) => (hall && hall.kind !== landmarkRules.railwayStations.commonHall ? [squareOfHall(hall)] : []));
const isOnFamousPlace = (outline: WorldPoint[]) => [...famousPlaces.map(({ ground }) => ground), ...stationGrounds].some((ground) => overlapArea(outline, ground) > 0);
// No house, no tree on the ground of a petrol pump.
for (const { forecourt } of petrolPumps) for (const bucket of bucketsOf(forecourt)) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), forecourt]);
const isOnForecourt = (outline: WorldPoint[]) => petrolPumps.some(({ forecourt }) => overlapArea(outline, forecourt) > 0);
const keptHouses = houses
  .sort((one, other) => other.squareMetres - one.squareMetres)
  .filter(({ outline, squareMetres }) => {
    if (isOnForecourt(outline) || isOnFamousPlace(outline)) return false;
    const buckets = bucketsOf(outline);
    const neighbours = new Set(buckets.flatMap((bucket) => keptByBucket.get(bucket) ?? []));
    for (const neighbour of neighbours) {
      const covered = isConvex(neighbour) ? overlapArea(outline, neighbour) : isInsidePolygon(centreOf(outline).x, centreOf(outline).z, neighbour) ? squareMetres : 0;
      if (covered > squareMetres * rules.realBuildingOverlaps.dropSmallerWhenCoveredShare) return false;
    }
    for (const bucket of buckets) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), outline]);
    return true;
  });

// Some blocks have their streets in the data but hardly a house. There the plots along the streets get made-up ones.
const streetMetresByChunk = new Map<string, number>();
const housesByChunk = new Map<string, number>();
for (const { outline } of keptHouses) {
  const { x, z } = centreOf(outline);
  housesByChunk.set(chunkKeyAt(x, z), (housesByChunk.get(chunkKeyAt(x, z)) ?? 0) + 1);
}
const { emptyBlocks } = outerRules;
const LOOK_ALONG_EVERY_METRES = 5;
const streets = roads.filter((road) => road.hasHousesAlongside && !road.heights);
for (const { line } of streets) {
  walkAlong(line, 0, () => LOOK_ALONG_EVERY_METRES, ({ x, z }) => streetMetresByChunk.set(chunkKeyAt(x, z), (streetMetresByChunk.get(chunkKeyAt(x, z)) ?? 0) + LOOK_ALONG_EVERY_METRES));
}
const isEmptyBlock = ({ x, z }: WorldPoint) => {
  const streetMetres = streetMetresByChunk.get(chunkKeyAt(x, z)) ?? 0;
  return streetMetres >= emptyBlocks.fromStreetMetres && (housesByChunk.get(chunkKeyAt(x, z)) ?? 0) < (streetMetres / 100) * emptyBlocks.housesPerHundredStreetMetres;
};
const openGround = source.areas.map(({ outline }) => worldOutline(outline)).map((outline) => ({ outline, ...boxAround(outline) }));
const isOnOpenGround = (spot: WorldPoint) => openGround.some((area) => isIn(area, spot) && isInsidePolygon(spot.x, spot.z, area.outline));
let madeUpHouses = 0;
for (const { line, widthMetres } of streets) {
  for (const side of [1, -1]) {
    const random = new SeededRandom(`outer-plots:${toDecimetres(line[0].x)}:${toDecimetres(line[0].z)}:${toDecimetres(line.at(-1)!.x)}:${side}`);
    let frontageMetres = 0;
    const nextPlot = () => (frontageMetres = random.between(emptyBlocks.frontageMetres.min, emptyBlocks.frontageMetres.max));
    walkAlong(line, nextPlot() / 2, () => frontageMetres / 2 + nextPlot() / 2, (point, direction) => {
      const depthMetres = random.between(emptyBlocks.depthMetres.min, emptyBlocks.depthMetres.max);
      if (random.next() >= emptyBlocks.share || !isEmptyBlock(point) || !isOuter(point)) return;
      const inward = { x: -direction.z * side, z: direction.x * side };
      const corner = (alongMetres: number, inMetres: number): WorldPoint => ({ x: point.x + direction.x * alongMetres + inward.x * inMetres, z: point.z + direction.z * alongMetres + inward.z * inMetres });
      const [half, front] = [frontageMetres / 2, widthMetres / 2 + rules.gapBetweenRoadAndHouseMetres];
      const plot = [corner(-half, front), corner(half, front), corner(half, front + depthMetres), corner(-half, front + depthMetres)];
      const lookAt = [...plot, corner(0, front + depthMetres / 2), corner(0, front + depthMetres), corner(-half, front + depthMetres / 2), corner(half, front + depthMetres / 2)];
      // The spots alone are not enough: a narrow gali fits between two of them, and the house would stand right across it.
      const clearMetres = rules.gapBetweenRoadAndHouseMetres / 2;
      const isAcrossRoad = [...new Set(lookAt.flatMap((spot) => [...roadSegments.near(spot), ...raisedSegments.near(spot)]))].some(({ start, end, halfWidth }) => overlapArea(plot, roadRectangle(start, end, halfWidth + clearMetres)) > 0);
      const isTaken = isAcrossRoad || lookAt.some((spot) => !isOuter(spot) || roadSegments.near(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + clearMetres) || isUnderOrOnFlyover(spot) || isOnOpenGround(spot));
      if (isTaken || stationSquares.some((square) => overlapArea(plot, square) > 0) || bucketsOf(plot).flatMap((bucket) => keptByBucket.get(bucket) ?? []).some((neighbour) => overlapArea(neighbour, plot) > rules.houseWalls.mostOverlapSquareMetres)) return;
      keptHouses.push({ outline: plot, squareMetres: polygonArea(plot), floors: null });
      for (const bucket of bucketsOf(plot)) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), plot]);
      madeUpHouses++;
    });
  }
}

/** The wall that faces a road, and that road: as the detailed map's builder picks it. */
function frontOf(outline: WorldPoint[]): { edge: number; roadNumber: number } | null {
  const SHORTEST_FRONT_WALL_METRES = 1.5;
  let front: { edge: number; roadNumber: number } | null = null;
  let closestGap = rules.buildings.frontWallReachMetres;
  outline.forEach((corner, edge) => {
    const next = outline[(edge + 1) % outline.length];
    if (Math.hypot(next.x - corner.x, next.z - corner.z) < SHORTEST_FRONT_WALL_METRES) return;
    const middle = { x: (corner.x + next.x) / 2, z: (corner.z + next.z) / 2 };
    for (const segment of roadSegments.near(middle)) {
      const gap = distanceToSegment(middle.x, middle.z, segment.start, segment.end) - segment.halfWidth;
      if (gap <= closestGap) [closestGap, front] = [gap, { edge, roadNumber: segment.wayId }];
    }
  });
  return front;
}

/** Null for a house too small to stand out. */
function floorsFromRadar(outline: WorldPoint[], squareMetres: number): number | null {
  const { fromSquareMetres, metresPerFloor, mostFloors, lookShareToCorners } = outerRules.heightsFromRadar;
  if (squareMetres < fromSquareMetres) return null;
  const centre = centreOf(outline);
  const looks = [centre, ...outline.map(({ x, z }) => ({ x: centre.x + (x - centre.x) * lookShareToCorners, z: centre.z + (z - centre.z) * lookShareToCorners }))];
  const heights = looks.flatMap((spot) => radarHeightAt(spot) ?? []).sort((one, other) => one - other);
  if (heights.length === 0) return null;
  return Math.max(1, Math.min(mostFloors, Math.round((heights[Math.floor(heights.length / 2)] - dryLandAt(centre)) / metresPerFloor)));
}
/** How tall each house became. */
const floorsOfHouses: Array<[WorldPoint[], number]> = [];
for (const { outline, squareMetres, floors } of keptHouses) {
  const centre = centreOf(outline);
  const { chunk, corner } = chunkAt(centre);
  const random = new SeededRandom(`outer:${toDecimetres(centre.x)}:${toDecimetres(centre.z)}`);
  const { floors: floorChances } = rules.buildings;
  const guessedFloors = Math.min(random.pickWeighted(floorChances.map(({ value }) => value), floorChances.map(({ weight }) => weight)), mostFloorsOn(squareMetres));
  const front = frontOf(outline);
  const hasShop = front !== null && random.next() < rules.shopChanceByRoadKind[roadByNumber.get(front.roadNumber)!.kind];
  const floorsHere = floors ?? floorsFromRadar(outline, squareMetres) ?? guessedFloors;
  floorsOfHouses.push([outline, floorsHere]);
  chunk.houses.push([floorsHere, front?.edge ?? -1, Number(hasShop), ...packLine(outline, corner)]);
}

// The detailed map from afar: its houses as plain boxes.
for (const chunkKey of chunkKeysOfDetailedMap) {
  const { buildings } = chunkSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/${chunkKey}.json`));
  for (const building of buildings) {
    const { middle, lengthMetres, widthMetres, headingDegrees } = boxAlongLongestWall(building.footprint);
    const { chunk, tile, corner } = chunkAt(middle);
    const place = [middle.x - corner.x, middle.z - corner.z, lengthMetres, widthMetres].map(toDecimetres);
    chunk.detailedHouses.push(...place, Math.round(headingDegrees), building.floors, numberIn(tile.colours, building.upperWallColour ?? building.wallColour));
  }
}

// ---- Poles and parked vehicles, beside and on the roads ----

const isOnAnotherRoad = (spot: WorldPoint, roadNumber: number) =>
  roadSegments.near(spot).some((segment) => segment.wayId !== roadNumber && distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth);
const { poles: poleRules, parkedVehicles: parking } = rules;
let poleCount = 0;
let parkedCount = 0;
for (const { number, line, kind, widthMetres, isOneWay: isOneWayRoad } of roads) {
  const random = new SeededRandom(`outer-road:${toDecimetres(line[0].x)}:${toDecimetres(line[0].z)}:${line.length}`);
  if (outerRules.poleRoadKinds.includes(kind) && widthMetres >= poleRules.minRoadWidthMetres) {
    let lastChunk: OuterChunk | null = null;
    walkAlong(line, random.between(0, poleRules.spacingMetres.min), () => random.between(poleRules.spacingMetres.min, poleRules.spacingMetres.max), (point, direction) => {
      const offset = widthMetres / 2 + poleRules.pastRoadEdgeMetres;
      // On the right of a one-way road is its divider.
      const side = isOneWayRoad ? -1 : 1;
      const spot = { x: point.x - direction.z * offset * side, z: point.z + direction.x * offset * side };
      const heightMetres = random.between(poleRules.heightMetres.min, poleRules.heightMetres.max);
      if (!isOuter(spot) || isOnAnotherRoad(spot, number) || isUnderOrOnFlyover(spot) || isUnder(underHalls, spot)) return;
      const { chunk, corner } = chunkAt(spot);
      // The cables go from pole to pole along one road, never across to the next road's poles.
      if (chunk !== lastChunk) chunk.poles.push([]);
      lastChunk = chunk;
      chunk.poles.at(-1)!.push(...[spot.x - corner.x, spot.z - corner.z, heightMetres].map(toDecimetres));
      poleCount++;
    });
  }
  const parkingHere = parking.byRoadKind[kind];
  const kindsHere = parkingHere?.types.filter(({ value }) => widthMetres >= parking.twoWheelersOnlyBelowRoadWidthMetres || ['scooter', 'motorbike'].includes(value)) ?? [];
  if (!parkingHere || kindsHere.length === 0) continue;
  const nextGap = () => random.between(parkingHere.gapMetres.min, parkingHere.gapMetres.max) * outerRules.parkedGapTimes;
  walkAlong(line, parking.keepClearOfRoadEndsMetres + nextGap() / 2, nextGap, (point, direction, distanceAlong, totalLength) => {
    const { type, model } = pickParkedModel(random, kindsHere);
    const colour = pickParkedColour(random, model);
    const side = random.next() < 0.5 ? 1 : -1;
    const turnDegrees = (random.next() < 0.5 ? 180 : 0) + random.between(-parking.headingWobbleDegrees, parking.headingWobbleDegrees);
    const offset = widthMetres / 2 - model.widthMetres / 2 - parking.insetFromRoadEdgeMetres;
    if (offset <= 0 || distanceAlong > totalLength - parking.keepClearOfRoadEndsMetres) return;
    const spot = { x: point.x - direction.z * side * offset, z: point.z + direction.x * side * offset };
    if ([spot, ...parkedVehicleCorners(spot, direction, model)].some((place) => !isOuter(place) || isOnAnotherRoad(place, number) || isUnderOrOnFlyover(place))) return;
    const { chunk, tile, corner } = chunkAt(spot);
    const headingDegrees = Math.round((Math.atan2(direction.x, -direction.z) * 180) / Math.PI + turnDegrees + 720) % 360;
    chunk.parked.push(toDecimetres(spot.x - corner.x), toDecimetres(spot.z - corner.z), headingDegrees, numberIn(tile.vehicleTypes, type), numberIn(tile.colours, colour));
    parkedCount++;
  });
}

// ---- Water, parks and their trees ----

const hasHouse = ({ x, z }: WorldPoint) => (keptByBucket.get(`${Math.floor(x / BUCKET_METRES)},${Math.floor(z / BUCKET_METRES)}`) ?? []).some((outline) => isInsidePolygon(x, z, outline));
const { stops: busStops, madeUp: madeUpBusStops } = roadside.busStops(pointsWith('highway', 'bus_stop'), hasHouse);
placeThings(busStops);

// ---- Landmarks ----

const houseNear = (spot: WorldPoint) => keptByBucket.get(`${Math.floor(spot.x / BUCKET_METRES)},${Math.floor(spot.z / BUCKET_METRES)}`) ?? [];
/** Whether nothing else stands or runs there; a big outline is looked at all over. */
const isFreeGround = (outline: WorldPoint[]) => {
  const looks = [...withPointsEvery([...outline, outline[0]], 2), centreOf(outline)];
  return looks.every((spot) => isOuter(spot) && !isOnRoadOrTrack(spot, 0.3) && !isUnderOrOnFlyover(spot) && !isInWater(spot) && !hasHouse(spot)) && !houseNear(centreOf(outline)).some((house) => overlapArea(outline, house) > 0);
};
const placeLandmark = (kind: string, spot: Placed, liftMetres = 0, size = 1, inTileOf: WorldPoint = spot) => {
  const { tile, corner } = chunkAt(inTileOf);
  tile.landmarks.push(numberIn(tile.landmarkKinds, kind), toDecimetres(spot.x - corner.x), toDecimetres(spot.z - corner.z), spot.headingDegrees, toDecimetres(liftMetres), Math.round(size * 100));
};
/** The pieces of a line by the tile they lie in. */
function byTile(line: WorldPoint[], keep: (middle: WorldPoint) => boolean): Array<{ tileKey: string; points: WorldPoint[] }> {
  const pieces: Array<{ tileKey: string; points: WorldPoint[] }> = [];
  let isGoingOn = false;
  line.slice(0, -1).forEach((start, index) => {
    const end = line[index + 1];
    const middle = halfway(start, end);
    if (!keep(middle)) return void (isGoingOn = false);
    const tileKey = tileKeyAt(middle.x, middle.z);
    if (!isGoingOn || pieces.at(-1)!.tileKey !== tileKey) pieces.push({ tileKey, points: [start] });
    pieces.at(-1)!.points.push(end);
    isGoingOn = true;
  });
  return pieces;
}
for (const { line } of railTracks) for (const { tileKey, points } of byTile(line, isOuter)) tileFor(tileKey).tracks.push(packLine(points, cornerOfTile(tileKey)));
const masts = mastsBeside(railTracks, (spot) => isOuter(spot) && !roadSegments.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth) && !isUnderOrOnFlyover(spot) && !hasHouse(spot));
for (const mast of masts) placeLandmark('rail-mast', mast);
for (const outline of platformsLeftOver) {
  const middle = centreOf(outline);
  const tileKey = tileKeyAt(middle.x, middle.z);
  tileFor(tileKey).platforms.push(packLine(outline, cornerOfTile(tileKey)));
}
for (const { name, hall, platforms, bridges, ...spot } of railwayStations) {
  const { tile, corner } = chunkAt(spot);
  const inTile = ({ x, z }: WorldPoint) => [toDecimetres(x - corner.x), toDecimetres(z - corner.z)];
  tile.railwayStations.push({
    name,
    hall: hall && { kind: hall.kind, at: [...inTile(hall), Math.round(hall.headingDegrees)] },
    platforms: platforms.map((platform) => platform.flatMap((slice) => [...inTile(slice), toDecimetres(slice.widthMetres)])),
    bridges: bridges.map((bridge) => bridge.flatMap(inTile)),
  });
}
let entranceCount = 0;
for (const station of metroStations) {
  const { tile, corner } = chunkAt(station);
  const deckMetres = metroDeckMetresAt(station);
  placeLandmark(`metro-station:${station.lineColour}:${station.layout}`, station, deckMetres);
  tile.names.push({ text: station.name, at: [toDecimetres(station.x - corner.x), toDecimetres(station.z - corner.z), station.headingDegrees, toDecimetres(deckMetres)] });
  for (const entrance of entrancesOf(station, isFreeGround)) {
    // A station and its entrances come and go together.
    placeLandmark(`metro-entrance:${station.lineColour}`, entrance, 0, 1, station);
    keptByBucket.set(bucketsOf([entrance])[0], [...houseNear(entrance), rectangle(entrance, entrance.headingDegrees, landmarkRules.metroStations.entrances.lengthMetres, landmarkRules.metroStations.entrances.depthMetres)]);
    const along = directionOfHeading(station.headingDegrees);
    const alongMetres = (entrance.x - station.x) * along.x + (entrance.z - station.z) * along.z;
    const inside = { x: station.x + along.x * alongMetres, z: station.z + along.z * alongMetres };
    tile.waysAcross.push(...[entrance.x - corner.x, entrance.z - corner.z, inside.x - corner.x, inside.z - corner.z, deckMetres].map(toDecimetres));
    entranceCount++;
  }
}
for (const place of famousPlaces) if (isOuter(place)) placeLandmark(place.kind, place);
const { pylons, spans } = powerLines(osmPlaces);
// Its arms, along which the tower is described, stand across the line.
const standingPylons = pylons.filter((pylon) => isOuter(pylon) && !isUnderOrOnFlyover(pylon) && !isOnRoadOrTrack(pylon, 0));
for (const pylon of standingPylons) placeLandmark(landmarkRules.powerLines.tower, { ...pylon, headingDegrees: (pylon.headingDegrees + 90) % 360 });
for (const [start, end] of spans) {
  if (![start, end].every((spot) => standingPylons.some(({ x, z }) => x === spot.x && z === spot.z))) continue;
  const { tile, corner } = chunkAt(start);
  tile.cables.push(...[start.x - corner.x, start.z - corner.z, end.x - corner.x, end.z - corner.z].map(toDecimetres));
}
const floorsByOutline = new Map(floorsOfHouses);
const placesOfWorship = landmarksOf(
  osmPlaces,
  (spot, withinMetres) => {
    if (!isOuter(spot)) return null;
    const near = houseNear(spot).filter((outline) => floorsByOutline.has(outline));
    const outline = near.find((candidate) => isInsidePolygon(spot.x, spot.z, candidate)) ?? near.find((candidate) => withinMetres > 0 && candidate.some((corner, index) => distanceToSegment(spot.x, spot.z, corner, candidate[(index + 1) % candidate.length]) < withinMetres));
    return outline ? { outline, floors: floorsByOutline.get(outline)! } : null;
  },
  isFreeGround,
);
for (const { kind, roofFloors, sizeMetres, ...spot } of placesOfWorship) placeLandmark(kind, spot, roofFloors * buildingStyles.floorHeightMetres, sizeMetres / landmarkRules.modelledAtMetres);
/** What is left of a tile where the detailed map lies on it, as upright boxes. */
function boxesOfTile(corner: WorldPoint): WorldPoint[][] {
  const hole = manifest.bounds;
  const [west, north, east, south] = [corner.x, corner.z, corner.x + tileSizeMetres, corner.z + tileSizeMetres];
  const [holeNorth, holeSouth] = [Math.min(Math.max(hole.minZ, north), south), Math.max(Math.min(hole.maxZ, south), north)];
  const isUntouched = hole.minX >= east || hole.maxX <= west || holeNorth >= holeSouth;
  const boxes = isUntouched
    ? [[west, north, east, south]]
    : [
        [west, north, east, holeNorth],
        [west, holeSouth, east, south],
        [west, holeNorth, Math.max(west, hole.minX), holeSouth],
        [Math.min(east, hole.maxX), holeNorth, east, holeSouth],
      ];
  return boxes
    .filter(([left, top, right, bottom]) => right > left && bottom > top)
    .map(([left, top, right, bottom]) => [{ x: left, z: top }, { x: right, z: top }, { x: right, z: bottom }, { x: left, z: bottom }]);
}
for (const { kind, outline: ring } of source.areas) {
  const outline = worldOutline(ring);
  if (polygonArea(outline) >= outerRules.overview.areasFromSquareMetres && beginsHere(outline)) overview.areas.push({ kind, outline: packLine(withoutSmallBends(outline), mapCentre) });
  const [columns, rows] = [outline.map(({ x }) => Math.floor(x / tileSizeMetres)), outline.map(({ z }) => Math.floor(z / tileSizeMetres))];
  for (let column = Math.min(...columns); column <= Math.max(...columns); column++) {
    for (let row = Math.min(...rows); row <= Math.max(...rows); row++) {
      const corner = { x: column * tileSizeMetres, z: row * tileSizeMetres };
      if (!isOwn(corner)) continue;
      for (const window of boxesOfTile(corner)) {
        const part = clipToConvexWindow(outline, window);
        if (part.length >= 3 && polygonArea(part) > 1) tileFor(`${column}_${row}`).areas.push({ kind, outline: packLine(part, corner) });
      }
    }
  }
}
for (const { widthMetres, isNala, line } of waterLines) if (beginsHere(line)) overview.waterLines.push({ width: toDecimetres(widthMetres), ...(isNala ? { isNala: true } : {}), line: packLine(withoutSmallBends(line), mapCentre) });
for (const { cutMetres, isNala, line: wholeLine } of waterLinesToCut) {
  const line = cutAtBorders(wholeLine);
  // Cut where it goes from one tile into the next.
  let piece: WorldPoint[] = [];
  line.forEach((point, index) => {
    piece.push(point);
    const [here, next] = [tileKeyAt(piece[0].x, piece[0].z), line[index + 1]];
    if (piece.length < 2) return;
    const isOutside = isOuter(halfway(piece[0], piece[1]));
    if (next && tileKeyAt(point.x, point.z) === here && isOuter(halfway(point, next)) === isOutside) return;
    if (isOutside) tileFor(here).waterLines.push({ width: toDecimetres(cutMetres), ...(isNala ? { isNala: true } : {}), line: packLine(piece, cornerOfTile(here)) });
    piece = [point];
  });
}

// ---- What grows where ----

const { cellMetres, kinds: coverKinds, inParks } = outerRules.groundCover;
const kindByLandCover = new Map(coverKinds.flatMap(({ landCover: numbers }, kind) => numbers.map((number) => [number, kind] as const)));
const landCover = (await readJson(DATA_FILES.outerLandCover)) as PackedLandCover;
const landCoverClasses = gunzipSync(Buffer.from(landCover.packedClasses, 'base64'));
function coverKindAt(spot: WorldPoint): number {
  const { lat, lon } = toLatLon(spot.x, spot.z);
  const [column, row] = [Math.floor((lon - landCover.west) / landCover.degreesPerColumn), Math.floor((landCover.north - lat) / landCover.degreesPerRow)];
  if (column < 0 || row < 0 || column >= landCover.columns || row >= landCover.rows) return 0;
  return kindByLandCover.get(landCoverClasses[row * landCover.columns + column]) ?? 0;
}
const parks = source.areas.filter(({ kind }) => kind === 'park').map(({ outline }) => worldOutline(outline)).map((outline) => ({ outline, ...boxAround(outline) }));
const bareKinds = ['built', 'bare'].map(coverKindNumber);
let treeCount = 0;
const farCover: DistrictPart['farCover'] = [];
const cellsPerChunkSide = mapArea.chunkSizeMetres / cellMetres;
for (let west = own.minX; west < own.maxX; west += tileSizeMetres) {
  for (let north = own.minZ; north < own.maxZ; north += tileSizeMetres) {
    const parksHere = parks.filter((park) => park.maxX > west && park.minX < west + tileSizeMetres && park.maxZ > north && park.minZ < north + tileSizeMetres);
    const cells = new Uint8Array(cellsPerTileSide ** 2);
    const countsByChunk = new Map<string, number[]>();
    cells.forEach((_, index) => {
      const [column, row] = [west / cellMetres + (index % cellsPerTileSide), north / cellMetres + Math.floor(index / cellsPerTileSide)];
      const middle = { x: (column + 0.5) * cellMetres, z: (row + 0.5) * cellMetres };
      let kind = coverKindAt(middle);
      if (bareKinds.includes(kind) && parksHere.some((park) => isIn(park, middle) && isInsidePolygon(middle.x, middle.z, park.outline))) kind = coverKindNumber(inParks);
      const chunkKey = `${Math.floor(column / cellsPerChunkSide)}_${Math.floor(row / cellsPerChunkSide)}`;
      if (!countsByChunk.has(chunkKey)) countsByChunk.set(chunkKey, coverKinds.map(() => 0));
      countsByChunk.get(chunkKey)![kind] += 1;
      const tree = treeOfCell(kind, column, row);
      // A square without a tree goes on as the one before it: that packs smaller.
      const isBarred = tree
        ? !isOuter(tree) || isInWater(tree) || isOnRoadOrTrack(tree, rules.trees.clearanceMetres / 2) || isUnderOrOnFlyover(tree, rules.trees.clearanceMetres) || isUnder(underStations, tree) || hasHouse(tree)
        : index % cellsPerTileSide > 0 && (cells[index - 1] & NO_TREE) > 0;
      if (tree && !isBarred) treeCount++;
      cells[index] = kind | (isBarred ? NO_TREE : 0);
    });
    for (const [chunkKey, counts] of countsByChunk) {
      const [column, row] = chunkKey.split('_').map(Number);
      farCover.push([column, row, counts.indexOf(Math.max(...counts))]);
    }
    tileFor(tileKeyAt(west, north)).cover = packCover(cells);
  }
}

// ---- Writing ----

const ownTiles = [...tiles.values()].filter(({ key }) => isOwn(cornerOfTile(key)));
for (const tile of ownTiles) await writeFile(`${DATA_FILES.outerOutputFolder}/${tile.key}.json`, JSON.stringify(outerTileSchema.parse(tile)));
/** The game's ground at the border looks at the next points of the net, too. */
const LAND_BEYOND_METRES = 300;
const landBox = inCity(widened(own, LAND_BEYOND_METRES));
const district = {
  land: { terrain: packNet(partOfNet(terrain, landBox)), waterLevels: packNet(partOfNet(waterLevels, landBox)), ...waterForGame, causeways: land.causeways },
  flyovers,
  viaducts,
  traffic: packTraffic(trafficNetwork, deckLevels, meetsOthersAt),
};
outerDistrictSchema.parse(district);
await writeFile(districtOutputFile(districtKey), JSON.stringify(district));
const countIn = (count: (chunk: OuterChunk) => number) => ownTiles.reduce((sum, { chunks: chunksOfTile }) => sum + chunksOfTile.reduce((sumOfTile, chunk) => sumOfTile + count(chunk), 0), 0);
const part: DistrictPart = {
  overview,
  tileKeys: ownTiles.map(({ key }) => key),
  farCover,
  counts: {
    houses: countIn((chunk) => chunk.houses.length),
    'made up in empty blocks, about': madeUpHouses,
    'poles beside the roads, about': poleCount,
    'parked vehicles': countIn((chunk) => chunk.parked.length / 5),
    trees: treeCount,
    'km of road above the ground': raisedMetres / 1000,
    'pieces of metro viaduct': viaducts.length,
    'points the traffic knows': trafficNetwork.points.length / 2,
    'junctions with signals': trafficNetwork.signals.length,
    'zebra crossings': trafficNetwork.zebras.length / 4,
    'bus stops': busStops.filter(isOwn).length,
    'of them made up, about': madeUpBusStops,
    'petrol pumps, about': petrolPumps.length,
    'metro stations': metroStations.filter(isOwn).length,
    'power towers': standingPylons.filter(isOwn).length,
    'places of worship and water towers': placesOfWorship.filter(isOwn).length,
    'roads that end at the detailed map without joining one': looseEnds,
  },
};
await writeFile(partFile(districtKey), JSON.stringify(part));
