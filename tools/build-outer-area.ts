// Turns the downloaded open data for the city round the detailed map into the small files the game reads (public/outer/).
//
//   npm run map:build-outer        (after npm run map:download-outer, map:download-outer-roads and map:build)
//
// Nothing here is corrected by hand: outlines and roads are taken as the data has them, houses are kept off the roads,
// and what the data does not say (floors, shops, poles, parked vehicles) is picked by the rules in
// data/config/generation-rules.json. What lies on the detailed map is left out, but for how it looks from afar.
//
// Map data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation (ODbL).

import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { buildingStyles, generationRules, landmarks as landmarkRules, mapArea } from '../src/config/worldConfig';
import { chunkSchema, manifestSchema, walkingNetworkSchema, type Flyover, type RoadPiece, type Terrain } from '../src/schema/mapOutputSchemas';
import { outerFlyoversSchema, outerIndexSchema, outerLandSchema, outerOverviewSchema, outerTileSchema, outerTrafficSchema, outerTrainsSchema, type OuterChunk, type OuterOverview, type OuterTile, type PackedNet } from '../src/schema/outerSchemas';
import { boxAlongLongestWall } from '../src/world/houseBoxes';
import { boxAround, centreOf, clipToConvexWindow, distanceToSegment, flatten, isConvex, isInsidePolygon, overlapArea, nearestPointOnSegment, pointsFromFlat, polygonArea, rectangle, roundToDecimetre, withPointsEvery } from '../src/world/geometry';
import { compassHeading, rampWallsAt } from '../src/world/flyoverShape';
import { lanesFor } from '../src/world/lanes';
import { cellsPerTileSide, coverKindNumber, NO_TREE, packCover, treeOfCell } from '../src/world/groundCover';
import { HeightNet } from '../src/world/heightNet';
import { mostFloorsOn } from '../src/world/houseLooks';
import { chunkKeyAt, toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { cornerOfTile, packLine, tileKeyAt, tileKeyOfChunk, tileSizeMetres, toDecimetres } from '../src/world/outerPlaces';
import { SeededRandom } from '../src/world/seededRandom';
import { directionOfHeading } from '../src/world/viewAngles';
import { Waterways } from '../src/world/waterways';
import type { PackedLandCover } from './download-landcover';
import type { LonLatLine, OuterAreaSource } from './download-outer-area';
import type { OuterRoadsSource, OuterWay } from './download-outer-roads';
import type { RoadPointsSource } from './download-road-points';
import { DATA_FILES, readJson, readReality } from './dataFiles';
import { isTwisted, roadRectangle, trimOffRoads } from './houseOutlines';
import { estimateLand } from './landHeights';
import { parkedVehicleCorners, pickParkedColour, pickParkedModel } from './parking';
import { OuterRoadside, type PlacedThing } from './outerRoadside';
import { buildOuterTraffic, packTraffic, type DrivenRoad, type MarkedSpot } from './outerTraffic';
import { workOutHeights } from './roadHeights';
import type { OuterPlacesSource } from './download-outer-places';
import { landmarksOf, mastsBeside, metroStationsOn, entrancesOf, powerLines, railwayPlatforms, tracksOnGround, type Placed } from './outerLandmarks';
import { colourOfLine, metroPaths, railPaths } from './trainPaths';
import { RoadSegments } from './roadSegments';
import { knownLanes, speedKmhOf } from './roadTags';
import { walkAlong } from './walkAlong';

const rules = generationRules;
const outerRules = rules.outerArea;
type RoadKind = RoadPiece['kind'];
const source = (await readJson(DATA_FILES.outerArea)) as OuterAreaSource;
const manifest = manifestSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/manifest.json`));

const worldLine = (line: LonLatLine): WorldPoint[] => line.map(([lon, lat]) => toWorld(lat, lon));
/** A ring says its first corner twice. */
const worldOutline = (ring: LonLatLine): WorldPoint[] => worldLine(ring.slice(0, -1));

// Whole tiles only, or the player would come to an edge with half a street.
const { box } = mapArea.outerArea;
const [southWest, northEast] = [toWorld(box.south, box.west), toWorld(box.north, box.east)];
const bounds = {
  minX: Math.ceil(southWest.x / tileSizeMetres) * tileSizeMetres,
  maxX: Math.floor(northEast.x / tileSizeMetres) * tileSizeMetres,
  minZ: Math.ceil(northEast.z / tileSizeMetres) * tileSizeMetres,
  maxZ: Math.floor(southWest.z / tileSizeMetres) * tileSizeMetres,
};
const isIn = (area: typeof bounds, { x, z }: WorldPoint) => x >= area.minX && x < area.maxX && z >= area.minZ && z < area.maxZ;
const isOuter = (spot: WorldPoint) => isIn(bounds, spot) && !isIn(manifest.bounds, spot);

const detailedNetwork = walkingNetworkSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/walking-network.json`));
/** The roads of the detailed map as drawn, and as people and traffic know them: those end at the last point the data has inside it. */
const [drawnOnDetailedMap, linkedOnDetailedMap] = [new RoadSegments(), new RoadSegments()];
const detailedHouses: Array<ReturnType<typeof boxAround> & { outline: WorldPoint[] }> = [];
for (const chunkKey of manifest.chunkKeys) {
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
  if (!tile) tiles.set(tileKey, (tile = { key: tileKey, roadNames: [], vehicleTypes: [], colours: [], thingKinds: [], cover: '', tracks: [], platforms: [], landmarkKinds: [], landmarks: [], cables: [], waysAcross: [], names: [], areas: [], waterLines: [], chunks: [] }));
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

// ---- The land and the water in it ----

const { terrain, waterLevels, radarHeightAt } = await estimateLand();
const packNet = ({ heightsMetres, ...net }: Terrain): PackedNet => ({ ...net, heights: heightsMetres.map((heightMetres, index) => Math.round(heightMetres * 10) - Math.round((heightsMetres[index - 1] ?? 0) * 10)) });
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
    if (isShapedAlready(point)) pieces.push([]);
    else pieces.at(-1)!.push(point);
  }
  return pieces.filter((piece) => piece.length > 1).map((piece) => ({ ...looks, line: withoutStraightPoints(piece) }));
});
const landFile = {
  terrain: packNet(terrain),
  waterLevels: packNet(waterLevels),
  water: waterOutlines.map((outline) => ({ outline: packLine(outline, mapCentre) })),
  waterLines: waterLinesToCut.map(({ line, cutMetres, isNala }) => ({ width: toDecimetres(cutMetres), ...(isNala ? { isNala: true } : {}), line: packLine(line, mapCentre) })),
  causeways: [] as Array<{ width: number; line: number[] }>,
};
const landNet = new HeightNet(terrain);
const waterways = new Waterways(outerLandSchema.parse(landFile), landNet, manifest.nala);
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

const osmRoads = (await readJson(DATA_FILES.outerRoads)) as OuterRoadsSource;
const reality = await readReality();
for (const { name, osmWayId, afterOsmNodeId, points } of reality.roadBends) {
  const way = osmRoads.ways.find(({ id }) => id === osmWayId);
  const afterIndex = way?.nodes.indexOf(afterOsmNodeId) ?? -1;
  if (!way || afterIndex < 0) throw new Error(`roads.json → bends "${name}": OSM way ${osmWayId} with the point ${afterOsmNodeId} is not among the roads of the city`);
  way.geometry.splice(afterIndex + 1, 0, ...points);
}
const wayLine = ({ geometry }: OuterWay): WorldPoint[] => geometry.map(({ lat, lon }) => toWorld(lat, lon));
const typeOfRoad = (roadClass: string) => {
  const type = rules.roadTypes[roadClass] ?? rules.roadTypes[outerRules.otherRoadTypes[roadClass]];
  if (!type) throw new Error(`generation-rules.json says nothing about roads of the kind "${roadClass}" (roadTypes or outerArea → otherRoadTypes)`);
  return type;
};
const { lanes: laneRules, flyovers: flyoverRules } = outerRules;
const isForFeet = (roadClass: string) => typeOfRoad(roadClass).kind === 'footpath';
/** Kinds of road that are taken whole from OpenStreetMap: it knows their lanes. The small ones come from Overture, but for their bridges. */
const isBigger = (roadClass: string) => laneRules.whenUnknown[roadClass] !== undefined;
const isYes = (tag: string | undefined) => tag !== undefined && tag !== 'no';
// A footbridge or a subway for people would only be a path lying across the road here.
const osmWays = osmRoads.ways.filter(({ tags, geometry }) => tags.highway && geometry.length > 1 && !(isForFeet(tags.highway) && (isYes(tags.bridge) || isYes(tags.tunnel))));
const isOneWay = ({ oneway, highway, junction }: Record<string, string>) => (oneway ? oneway !== 'no' : highway.startsWith('motorway') || junction === 'roundabout');
const widthsOfLanes = ({ tags }: OuterWay) => {
  if (!isBigger(tags.highway)) return { widthMetres: typeOfRoad(tags.highway).widthMetres, narrowestMetres: typeOfRoad(tags.highway).widthMetres };
  const lanes = Number.parseInt(tags.lanes ?? '', 10) || laneRules.whenUnknown[tags.highway] * (isOneWay(tags) ? 1 : 2);
  return { widthMetres: lanes * laneRules.laneMetres + laneRules.edgesMetres, narrowestMetres: lanes * laneRules.narrowestLaneMetres };
};

/** Two carriageways, or a road and the ramp beside it, are drawn apart in the data by less than their width now and then. Each gives way then. */
function widthsBesideEachOther(ways: OuterWay[]): Map<number, number> {
  const LOOK_EVERY_METRES = 15;
  const WIDEST_METRES = 24;
  const PARALLEL_FROM = Math.cos((12 * Math.PI) / 180);
  /** A road that only touches another at its end is not beside it. */
  const BESIDE_FROM_METRES = 3;
  const own = new Map(ways.map((way) => [way.id, widthsOfLanes(way)]));
  const segments = new RoadSegments();
  for (const way of ways) segments.addRoad(way.id, wayLine(way), WIDEST_METRES);
  return new Map(
    ways.map((way) => {
      const { widthMetres, narrowestMetres } = own.get(way.id)!;
      const roomAlong: number[] = [];
      walkAlong(wayLine(way), LOOK_EVERY_METRES / 2, () => LOOK_EVERY_METRES, (point, direction) => {
        let roomMetres = widthMetres;
        for (const { wayId, start, end } of segments.near(point)) {
          const length = Math.hypot(end.x - start.x, end.z - start.z);
          if (wayId === way.id || length === 0 || Math.abs(((end.x - start.x) * direction.x + (end.z - start.z) * direction.z) / length) < PARALLEL_FROM) continue;
          const apartMetres = distanceToSegment(point.x, point.z, start, end);
          const other = own.get(wayId)!.widthMetres;
          if (apartMetres > BESIDE_FROM_METRES) roomMetres = Math.min(roomMetres, ((apartMetres - laneRules.medianMetres) * 2 * widthMetres) / (widthMetres + other));
        }
        roomAlong.push(roomMetres);
      });
      // Where they part they are close together for a while; the middle one of all looks is how it is along most of the road.
      const usualRoom = roomAlong.sort((one, other) => one - other)[Math.floor(roomAlong.length / 2)] ?? widthMetres;
      return [way.id, Math.max(narrowestMetres, Math.min(widthMetres, usualRoom))];
    }),
  );
}
/** The data cuts one road into many ways. Those that carry straight on with the same lanes get one width, or the edge of the road would jump at every joint. */
function sameWidthAlongARoad(ways: OuterWay[], widths: Map<number, number>): Map<number, number> {
  const CARRIES_ON_WITHIN = Math.cos((30 * Math.PI) / 180);
  const headOf = new Map(ways.map(({ id }) => [id, id]));
  const headFor = (id: number): number => (headOf.get(id) === id ? id : headFor(headOf.get(id)!));
  const endsAt = new Map<number, Array<{ way: OuterWay; away: WorldPoint }>>();
  for (const way of ways) {
    const line = wayLine(way);
    for (const [node, end, inner] of [[way.nodes[0], line[0], line[1]], [way.nodes.at(-1)!, line.at(-1)!, line.at(-2)!]] as const) {
      const length = Math.hypot(inner.x - end.x, inner.z - end.z) || 1;
      endsAt.set(node, [...(endsAt.get(node) ?? []), { way, away: { x: (inner.x - end.x) / length, z: (inner.z - end.z) / length } }]);
    }
  }
  for (const ends of endsAt.values()) {
    for (const [index, one] of ends.entries()) {
      for (const other of ends.slice(index + 1)) {
        const goesStraightOn = -(one.away.x * other.away.x + one.away.z * other.away.z) > CARRIES_ON_WITHIN;
        if (goesStraightOn && widthsOfLanes(one.way).widthMetres === widthsOfLanes(other.way).widthMetres) headOf.set(headFor(one.way.id), headFor(other.way.id));
      }
    }
  }
  const sums = new Map<number, { metres: number; squareMetres: number }>();
  for (const way of ways) {
    const line = wayLine(way);
    const metres = line.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - line[index].x, point.z - line[index].z), 0);
    const sum = sums.get(headFor(way.id)) ?? { metres: 0, squareMetres: 0 };
    sums.set(headFor(way.id), { metres: sum.metres + metres, squareMetres: sum.squareMetres + metres * widths.get(way.id)! });
  }
  return new Map(ways.map(({ id }) => [id, sums.get(headFor(id))!.squareMetres / sums.get(headFor(id))!.metres]));
}
const widthOfWay = sameWidthAlongARoad(osmWays, widthsBesideEachOther(osmWays));

// Small roads from Overture. It marks a whole road as a bridge if only a part of it is one; that part comes from OpenStreetMap.
const smallBridges = new RoadSegments();
for (const way of osmWays) if (!isBigger(way.tags.highway)) smallBridges.addRoad(way.id, wayLine(way), 0);
const isOnSmallBridge = (spot: WorldPoint) => smallBridges.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < 0.5);
const smallRoads = source.roads
  .filter((road) => !isBigger(road.class) && !(isForFeet(road.class) && (road.isBridge || road.isTunnel)))
  .flatMap((road) => {
    const line = worldLine(road.line);
    const type = typeOfRoad(road.class);
    const pieces: WorldPoint[][] = [[line[0]]];
    line.slice(1).forEach((point, index) => {
      if (isOnSmallBridge(halfway(line[index], point))) pieces.push([point]);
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
const railways = osmRoads.ways.filter(({ tags }) => tags.railway === 'rail' && !isYes(tags.bridge) && !isYes(tags.tunnel));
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
    if (piece.length > 1) landFile.causeways.push({ width: toDecimetres(widthMetres), line: packLine(withoutStraightPoints(piece), mapCentre) });
    piece = [];
  };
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
for (const chunkKey of manifest.chunkKeys) {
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
    if (!isRaisedAt(road, index) || !isOuter(halfway(start, end))) {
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
  if (outerRules.overview.roadKinds.includes(kind) && road.line.some((point) => isIn(bounds, point))) {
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
    isOuter(spot) ||
    (acrossTheBorder.some(([start, end]) => distanceToSegment(spot.x, spot.z, start, end) < SAME_LINE_METRES) &&
      isIn(manifest.bounds, spot) &&
      !linkedOnDetailedMap.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < SAME_LINE_METRES));
  return { isOuterStretch, name, kind, widthMetres, lanes, speedKmh: speedKmhOf(way.tags), isOneWay: isOneWay(way.tags), line: isBackwards ? [...line].reverse() : line, heights: isBackwards ? [...heights].reverse() : heights };
});
const roadPoints = ((await readJson(DATA_FILES.roadPoints)) as RoadPointsSource).points.filter(({ id }) => !reality.pointsLeftOut.has(id)).map(({ lat, lon, tags }) => ({ ...toWorld(lat, lon), tags }));
const pointsWith = (tag: string, ...values: string[]) => roadPoints.filter(({ tags }) => values.includes(tags[tag]));
const marks = pointsWith('highway', 'traffic_signals', 'crossing').map(({ x, z, tags }): MarkedSpot => {
  const onlyWay = tags['traffic_signals:direction'];
  return { x, z, kind: tags.highway === 'crossing' ? 'crossing' : 'signal', ...(onlyWay === 'forward' || onlyWay === 'backward' ? { onlyWay } : {}) };
});
const { network: trafficNetwork, deckLevels, looseEnds } = buildOuterTraffic({
  detailed: detailedNetwork,
  roads: drivenRoads satisfies DrivenRoad[],
  marks,
  isRaised: isRaisedHeight,
  heightOnDetailedFlyover: (spot) => heightOnDetailedFlyover(spot) ?? 0,
  dryLandAt,
  isInDetailedMap: (spot) => isIn(manifest.bounds, spot),
});
const roadside = new OuterRoadside(drivenRoads, roadSegments, isOuter, isRaisedHeight, isUnderOrOnFlyover);
const placeThings = (things: PlacedThing[]) => {
  for (const { kind, x, z, headingDegrees } of things) {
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

// ---- The metro line ----

// Both tracks share one deck: it runs down the middle between them.
// The short tracks on which trains change from one to the other are left out.
const metroTracks = osmRoads.ways.filter(({ tags }) => tags.railway === 'subway' && isYes(tags.bridge) && !tags.service);
const trackSegments = new RoadSegments();
for (const track of metroTracks) trackSegments.addRoad(track.id, wayLine(track), flyoverRules.metro.tracksApartAtMostMetres);
const metroDone = new RoadSegments();
for (const { centreLine, halfWidthMetres } of manifest.viaducts) metroDone.addRoad(0, pointsFromFlat(centreLine), halfWidthMetres);
const isMetroDone = (spot: WorldPoint) => metroDone.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < flyoverRules.metro.widthMetres / 4);
/** Where the metro has to go higher, because a flyover passes underneath. */
const metroPeaks: Array<WorldPoint & { metres: number }> = [];
const viaductLines: WorldPoint[][] = [];
for (const track of metroTracks) {
  const middleLine = withPointsEvery(wayLine(track), rules.flyovers.sampleEveryMetres).map((point): WorldPoint => {
    const others = trackSegments.near(point).filter(({ wayId }) => wayId !== track.id);
    const nearest = others.map(({ start, end }) => nearestPointOnSegment(point.x, point.z, start, end)).sort((one, other) => Math.hypot(one.x - point.x, one.z - point.z) - Math.hypot(other.x - point.x, other.z - point.z))[0];
    const apartMetres = nearest ? Math.hypot(nearest.x - point.x, nearest.z - point.z) : Infinity;
    // Closer than a metre it is the next piece of the same track.
    return apartMetres > 1 && apartMetres < flyoverRules.metro.tracksApartAtMostMetres ? halfway(point, nearest) : point;
  });
  let piece: WorldPoint[] = [];
  const pieces: WorldPoint[][] = [];
  middleLine.slice(0, -1).forEach((start, index) => {
    const end = middleLine[index + 1];
    const middle = halfway(start, end);
    if (!isIn(bounds, middle) || isMetroDone(middle)) {
      piece = [];
      return;
    }
    if (piece.length === 0) pieces.push((piece = [start]));
    piece.push(end);
  });
  for (const line of pieces) {
    metroDone.addRoad(track.id, line, flyoverRules.metro.widthMetres / 2);
    viaductLines.push(line);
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
const viaducts = viaductLines.map((line): Flyover => {
  const pillars: number[] = [];
  walkAlong(line, rules.flyovers.pillarsEveryMetres / 2, () => rules.flyovers.pillarsEveryMetres, (point, direction) => {
    if (isClearForPillar(point) && !isUnderOrOnFlyover(point)) pillars.push(roundToDecimetre(point.x), roundToDecimetre(point.z), Math.round(compassHeading(direction)));
  });
  return { name: 'Delhi Metro', centreLine: flatten(line).map(roundToDecimetre), heightsMetres: line.map((point) => roundToCentimetre(metroDeckMetresAt(point))), halfWidthMetres: flyoverRules.metro.widthMetres / 2, pillars };
});

// ---- Railway tracks and metro stations ----

const osmPlaces = ((await readJson(DATA_FILES.outerPlaces)) as OuterPlacesSource).places;
const railTracks = tracksOnGround(osmRoads.ways);
const trackSegmentsOnGround = new RoadSegments();
for (const { id, line } of railTracks) trackSegmentsOnGround.addRoad(id, line, landmarkRules.tracks.bed.footWidthMetres / 2);
const isOnTrack = (spot: WorldPoint, clearMetres = 0) => trackSegmentsOnGround.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth + clearMetres);
const isOnRoadOrTrack = (spot: WorldPoint, clearMetres: number) =>
  roadSegments.near(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + clearMetres) || isOnTrack(spot, clearMetres);
const allViaductLines = [...manifest.viaducts.map(({ centreLine }) => pointsFromFlat(centreLine)), ...viaductLines];
const metroNames = metroTracks.filter(({ tags }) => tags.name).map((track) => ({ name: track.tags.name, line: wayLine(track) }));
const lineColourAt = (spot: WorldPoint) => {
  const metresTo = (line: WorldPoint[]) => Math.min(...line.slice(1).map((end, index) => distanceToSegment(spot.x, spot.z, line[index], end)));
  return colourOfLine(metroNames.map(({ name, line }) => ({ name, metres: metresTo(line) })).sort((one, other) => one.metres - other.metres)[0]?.name);
};
const allMetroStations = metroStationsOn(osmPlaces, allViaductLines, lineColourAt, () => true);
const metroStations = allMetroStations.filter(isOuter);
const trainPaths = [...railPaths(osmRoads.ways, (spot) => isIn(bounds, spot)), ...metroPaths(osmRoads.ways, allViaductLines, metroDeckMetresAt, allMetroStations)];

// ---- Houses ----

/** Every road, and what the detailed map's flyovers cover out here: no house stands through one. */
const surfacesNear = (spot: WorldPoint) => [...roadSegments.near(spot), ...raisedSegments.near(spot).filter(({ wayId }) => wayId === DETAILED_FLYOVER)];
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
const bucketsOf = (outline: WorldPoint[]) => [...new Set([centreOf(outline), ...outline].map(({ x, z }) => `${Math.floor(x / BUCKET_METRES)},${Math.floor(z / BUCKET_METRES)}`))];
// No house, no tree on the ground of a petrol pump.
for (const { forecourt } of petrolPumps) for (const bucket of bucketsOf(forecourt)) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), forecourt]);
const isOnForecourt = (outline: WorldPoint[]) => petrolPumps.some(({ forecourt }) => overlapArea(outline, forecourt) > 0);
const keptHouses = houses
  .sort((one, other) => other.squareMetres - one.squareMetres)
  .filter(({ outline, squareMetres }) => {
    if (isOnForecourt(outline)) return false;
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
      if (isTaken || bucketsOf(plot).flatMap((bucket) => keptByBucket.get(bucket) ?? []).some((neighbour) => overlapArea(neighbour, plot) > rules.houseWalls.mostOverlapSquareMetres)) return;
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
for (const chunkKey of manifest.chunkKeys) {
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
      if (!isOuter(spot) || isOnAnotherRoad(spot, number) || isUnderOrOnFlyover(spot)) return;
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
const placeLandmark = (kind: string, spot: Placed, liftMetres = 0, size = 1) => {
  const { tile, corner } = chunkAt(spot);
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
for (const outline of railwayPlatforms(osmPlaces)) {
  const middle = centreOf(outline);
  if (!outline.every(isOuter)) continue;
  const tileKey = tileKeyAt(middle.x, middle.z);
  tileFor(tileKey).platforms.push(packLine(outline, cornerOfTile(tileKey)));
}
let entranceCount = 0;
for (const station of metroStations) {
  const { tile, corner } = chunkAt(station);
  const deckMetres = metroDeckMetresAt(station);
  placeLandmark(`metro-station:${station.lineColour}`, station, deckMetres);
  tile.names.push({ text: station.name, at: [toDecimetres(station.x - corner.x), toDecimetres(station.z - corner.z), station.headingDegrees, toDecimetres(deckMetres)] });
  for (const entrance of entrancesOf(station, isFreeGround)) {
    placeLandmark(`metro-entrance:${station.lineColour}`, entrance);
    keptByBucket.set(bucketsOf([entrance])[0], [...houseNear(entrance), rectangle(entrance, entrance.headingDegrees, landmarkRules.metroStations.entrances.lengthMetres, landmarkRules.metroStations.entrances.depthMetres)]);
    const along = directionOfHeading(station.headingDegrees);
    const alongMetres = (entrance.x - station.x) * along.x + (entrance.z - station.z) * along.z;
    const inside = { x: station.x + along.x * alongMetres, z: station.z + along.z * alongMetres };
    tile.waysAcross.push(...[entrance.x - corner.x, entrance.z - corner.z, inside.x - corner.x, inside.z - corner.z, deckMetres].map(toDecimetres));
    entranceCount++;
  }
}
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
  if (polygonArea(outline) >= outerRules.overview.areasFromSquareMetres) overview.areas.push({ kind, outline: packLine(withoutSmallBends(outline), mapCentre) });
  const [columns, rows] = [outline.map(({ x }) => Math.floor(x / tileSizeMetres)), outline.map(({ z }) => Math.floor(z / tileSizeMetres))];
  for (let column = Math.min(...columns); column <= Math.max(...columns); column++) {
    for (let row = Math.min(...rows); row <= Math.max(...rows); row++) {
      const corner = { x: column * tileSizeMetres, z: row * tileSizeMetres };
      if (!isIn(bounds, corner)) continue;
      for (const window of boxesOfTile(corner)) {
        const part = clipToConvexWindow(outline, window);
        if (part.length >= 3 && polygonArea(part) > 1) tileFor(`${column}_${row}`).areas.push({ kind, outline: packLine(part, corner) });
      }
    }
  }
}
for (const { widthMetres, isNala, line } of waterLines) overview.waterLines.push({ width: toDecimetres(widthMetres), ...(isNala ? { isNala: true } : {}), line: packLine(withoutSmallBends(line), mapCentre) });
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
const chunksAcross = { firstColumn: bounds.minX / mapArea.chunkSizeMetres, firstRow: bounds.minZ / mapArea.chunkSizeMetres, columns: (bounds.maxX - bounds.minX) / mapArea.chunkSizeMetres, rows: (bounds.maxZ - bounds.minZ) / mapArea.chunkSizeMetres };
const farCover = new Uint8Array(chunksAcross.columns * chunksAcross.rows);
const cellsPerChunkSide = mapArea.chunkSizeMetres / cellMetres;
for (let west = bounds.minX; west < bounds.maxX; west += tileSizeMetres) {
  for (let north = bounds.minZ; north < bounds.maxZ; north += tileSizeMetres) {
    const parksHere = parks.filter((park) => park.maxX > west && park.minX < west + tileSizeMetres && park.maxZ > north && park.minZ < north + tileSizeMetres);
    const cells = new Uint8Array(cellsPerTileSide ** 2);
    const countsByChunk = new Map<number, number[]>();
    cells.forEach((_, index) => {
      const [column, row] = [west / cellMetres + (index % cellsPerTileSide), north / cellMetres + Math.floor(index / cellsPerTileSide)];
      const middle = { x: (column + 0.5) * cellMetres, z: (row + 0.5) * cellMetres };
      let kind = coverKindAt(middle);
      if (bareKinds.includes(kind) && parksHere.some((park) => isIn(park, middle) && isInsidePolygon(middle.x, middle.z, park.outline))) kind = coverKindNumber(inParks);
      const farIndex = (Math.floor(row / cellsPerChunkSide) - chunksAcross.firstRow) * chunksAcross.columns + Math.floor(column / cellsPerChunkSide) - chunksAcross.firstColumn;
      if (!countsByChunk.has(farIndex)) countsByChunk.set(farIndex, coverKinds.map(() => 0));
      countsByChunk.get(farIndex)![kind] += 1;
      const tree = treeOfCell(kind, column, row);
      // A square without a tree goes on as the one before it: that packs smaller.
      const isBarred = tree
        ? !isOuter(tree) || isInWater(tree) || isOnRoadOrTrack(tree, rules.trees.clearanceMetres / 2) || isUnderOrOnFlyover(tree, rules.trees.clearanceMetres) || hasHouse(tree)
        : index % cellsPerTileSide > 0 && (cells[index - 1] & NO_TREE) > 0;
      if (tree && !isBarred) treeCount++;
      cells[index] = kind | (isBarred ? NO_TREE : 0);
    });
    for (const [farIndex, counts] of countsByChunk) farCover[farIndex] = counts.indexOf(Math.max(...counts));
    tileFor(tileKeyAt(west, north)).cover = packCover(cells);
  }
}

// ---- Writing ----

await mkdir(DATA_FILES.outerOutputFolder, { recursive: true });
for (const fileName of await readdir(DATA_FILES.outerOutputFolder)) if (!tiles.has(fileName.replace('.json', ''))) await rm(`${DATA_FILES.outerOutputFolder}/${fileName}`);
let bytes = 0;
for (const tile of tiles.values()) {
  const file = `${DATA_FILES.outerOutputFolder}/${tile.key}.json`;
  await writeFile(file, JSON.stringify(outerTileSchema.parse(tile)));
  bytes += (await stat(file)).size;
}
const tileKeys = [...tiles.keys()].sort();
await writeFile(`${DATA_FILES.outerOutputFolder}/flyovers.json`, JSON.stringify(outerFlyoversSchema.parse({ flyovers, viaducts })));
const packedTrainPaths = trainPaths.map(({ kind, line, heightsMetres, stopsMetres }) => ({ kind, line: packLine(line, { x: 0, z: 0 }), heights: heightsMetres.map(toDecimetres), stops: stopsMetres.map(Math.round) }));
await writeFile(`${DATA_FILES.outerOutputFolder}/trains.json`, JSON.stringify(outerTrainsSchema.parse({ paths: packedTrainPaths })));
outerLandSchema.parse(landFile);
await writeFile(`${DATA_FILES.outerOutputFolder}/land.json`, JSON.stringify(landFile));
await writeFile(`${DATA_FILES.outerOutputFolder}/traffic.json`, JSON.stringify(outerTrafficSchema.parse(packTraffic(trafficNetwork, deckLevels))));
await writeFile(`${DATA_FILES.outerOutputFolder}/overview.json`, JSON.stringify(outerOverviewSchema.parse(overview)));
await writeFile(`${DATA_FILES.outerOutputFolder}/index.json`, JSON.stringify(outerIndexSchema.parse({ overtureRelease: source.release, osmDate: osmRoads.osmDate, bounds, tileKeys, farCover: { ...chunksAcross, cover: packCover(farCover) } })));
console.log(`Houses: ${keptHouses.length} (${trimmedOffRoads} cut back to the edge of a road, ${leftOutOnRoads} left out for standing on one, ${houses.length - keptHouses.length + madeUpHouses} drawn twice), ${madeUpHouses} of them made up in empty blocks`);
console.log(`Raised: ${flyovers.length} pieces of road, ${(raisedMetres / 1000).toFixed(1)} km; metro: ${viaducts.length} pieces`);
console.log(`Roads: ${roads.length}; poles: ${poleCount}; parked vehicles: ${parkedCount}; trees: ${treeCount}`);
console.log(`Traffic: ${trafficNetwork.points.length / 2} points, ${trafficNetwork.linkKinds.length} stretches of road, ${trafficNetwork.signals.length} junctions with signals, ${trafficNetwork.zebras.length / 4} zebras; ${looseEnds} roads end at the detailed map without joining one`);
console.log(`Beside the bigger roads: ${dividers.kerbs.length} pieces of kerb, ${dividers.things.length} lamps, ${busStops.length} bus stops (${madeUpBusStops} of them made up), ${petrolPumps.length} petrol pumps, ${speedBreakers.length} speed breakers, ${boards.length} direction boards`);
console.log(`Landmarks: ${(railTracks.length)} tracks with ${masts.length} masts, ${metroStations.length} metro stations with ${entranceCount} entrances (${metroStations.map(({ name }) => name).join(', ')}), ${standingPylons.length} power towers, ${placesOfWorship.length} places of worship and water towers`);
console.log(`Trains: ${trainPaths.map(({ kind, stopsMetres, line }) => `${kind} (${line.length} points, ${stopsMetres.length} stops)`).join(', ')}`);
console.log(`Wrote ${tiles.size} tiles, ${(bytes / 1e6).toFixed(1)} MB, to ${DATA_FILES.outerOutputFolder}/`);
