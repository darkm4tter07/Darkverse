// Turns the downloaded open data for the city round the detailed map into the small files the game reads (public/outer/).
//
//   npm run map:build-outer        (after npm run map:download-outer and npm run map:build)
//
// Nothing here is corrected by hand: outlines and roads are taken as the data has them, houses are kept off the roads,
// and what the data does not say (floors, shops, poles, parked vehicles) is picked by the rules in
// data/config/generation-rules.json. What lies on the detailed map is left out, but for how it looks from afar.
//
// Map data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation (ODbL).

import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { generationRules, mapArea } from '../src/config/worldConfig';
import { chunkSchema, manifestSchema } from '../src/schema/mapOutputSchemas';
import { outerIndexSchema, outerOverviewSchema, outerTileSchema, type OuterChunk, type OuterOverview, type OuterTile } from '../src/schema/outerSchemas';
import { boxAlongLongestWall } from '../src/world/houseBoxes';
import { centreOf, clipToConvexWindow, distanceToSegment, isConvex, isInsidePolygon, overlapArea, pointsFromFlat, polygonArea } from '../src/world/geometry';
import { mostFloorsOn } from '../src/world/houseLooks';
import { chunkKeyAt, toWorld, type WorldPoint } from '../src/world/projection';
import { cornerOfTile, packLine, tileKeyAt, tileKeyOfChunk, tileSizeMetres, toDecimetres } from '../src/world/outerPlaces';
import { SeededRandom } from '../src/world/seededRandom';
import type { LonLatLine, OuterAreaSource } from './download-outer-area';
import { DATA_FILES, readJson } from './dataFiles';
import { isTwisted, trimOffRoads } from './houseOutlines';
import { parkedVehicleCorners, pickParkedColour, pickParkedModel } from './parking';
import { RoadSegments } from './roadSegments';
import { walkAlong } from './walkAlong';

const rules = generationRules;
const outerRules = rules.outerArea;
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

const tiles = new Map<string, OuterTile>();
function tileFor(tileKey: string): OuterTile {
  let tile = tiles.get(tileKey);
  if (!tile) tiles.set(tileKey, (tile = { key: tileKey, roadNames: [], vehicleTypes: [], colours: [], areas: [], waterLines: [], chunks: [] }));
  return tile;
}
const chunks = new Map<string, OuterChunk>();
function chunkAt({ x, z }: WorldPoint): { chunk: OuterChunk; tile: OuterTile; corner: WorldPoint } {
  const key = chunkKeyAt(x, z);
  const tile = tileFor(tileKeyOfChunk(key));
  let chunk = chunks.get(key);
  if (!chunk) {
    chunks.set(key, (chunk = { key, houses: [], detailedHouses: [], roads: [], poles: [], parked: [], trees: [] }));
    tile.chunks.push(chunk);
  }
  return { chunk, tile, corner: cornerOfTile(tile.key) };
}
/** A word's number in a tile's list; it is added if it is new. */
function numberIn(list: string[], word: string): number {
  if (!list.includes(word)) list.push(word);
  return list.indexOf(word);
}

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

// ---- Roads ----

/** On screen everything is in English, and a mere number is not what people call a road. */
const readableName = (name: string | null) => (name && /^[\x20-\x7e–’]+$/.test(name) && /[A-Za-z]{2}/.test(name) ? name : null);

const roads = source.roads
  .filter((road) => !road.isTunnel)
  .flatMap((road, number) => {
    const type = rules.roadTypes[road.class] ?? rules.roadTypes[outerRules.otherRoadTypes[road.class]];
    if (!type) throw new Error(`generation-rules.json says nothing about roads of the kind "${road.class}" (roadTypes or outerArea → otherRoadTypes)`);
    return [{ ...road, name: readableName(road.name), number, line: cutAtBorders(worldLine(road.line)), kind: type.kind, widthMetres: type.widthMetres }];
  });
const roadByNumber = new Map(roads.map((road) => [road.number, road]));
const roadSegments = new RoadSegments();
for (const road of roads) roadSegments.addRoad(road.number, road.line, road.widthMetres / 2);

for (const { line, kind, widthMetres, name } of roads) {
  if (outerRules.overview.roadKinds.includes(kind) && line.some((point) => isIn(bounds, point))) {
    overview.roads.push({ kind, width: toDecimetres(widthMetres), ...(name ? { name } : {}), line: packLine(withoutSmallBends(line), mapCentre) });
  }
  let piece: WorldPoint[] = [];
  const finishPiece = () => {
    if (piece.length < 2) return;
    const { chunk, tile, corner } = chunkAt({ x: (piece[0].x + piece[1].x) / 2, z: (piece[0].z + piece[1].z) / 2 });
    chunk.roads.push({ kind, width: toDecimetres(widthMetres), ...(name ? { name: numberIn(tile.roadNames, name) } : {}), line: packLine(piece, corner) });
  };
  let keyBefore = '';
  for (let index = 0; index + 1 < line.length; index++) {
    const [start, end] = [line[index], line[index + 1]];
    const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
    const key = isOuter(middle) ? chunkKeyAt(middle.x, middle.z) : '';
    if (key !== keyBefore || key === '') {
      finishPiece();
      piece = key === '' ? [] : [start];
      keyBefore = key;
    }
    if (key !== '') piece.push(end);
  }
  finishPiece();
}

// ---- Houses ----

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
      return Array.from({ length: lookCount }, (_, look) => roadSegments.near({ x: corner.x + ((next.x - corner.x) * look) / lookCount, z: corner.z + ((next.z - corner.z) * look) / lookCount })).flat();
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
const keptHouses = houses
  .sort((one, other) => other.squareMetres - one.squareMetres)
  .filter(({ outline, squareMetres }) => {
    const buckets = bucketsOf(outline);
    const neighbours = new Set(buckets.flatMap((bucket) => keptByBucket.get(bucket) ?? []));
    for (const neighbour of neighbours) {
      const covered = isConvex(neighbour) ? overlapArea(outline, neighbour) : isInsidePolygon(centreOf(outline).x, centreOf(outline).z, neighbour) ? squareMetres : 0;
      if (covered > squareMetres * rules.realBuildingOverlaps.dropSmallerWhenCoveredShare) return false;
    }
    for (const bucket of buckets) keptByBucket.set(bucket, [...(keptByBucket.get(bucket) ?? []), outline]);
    return true;
  });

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

for (const { outline, squareMetres, floors } of keptHouses) {
  const centre = centreOf(outline);
  const { chunk, corner } = chunkAt(centre);
  const random = new SeededRandom(`outer:${toDecimetres(centre.x)}:${toDecimetres(centre.z)}`);
  const { floors: floorChances } = rules.buildings;
  const guessedFloors = Math.min(random.pickWeighted(floorChances.map(({ value }) => value), floorChances.map(({ weight }) => weight)), mostFloorsOn(squareMetres));
  const front = frontOf(outline);
  const hasShop = front !== null && random.next() < rules.shopChanceByRoadKind[roadByNumber.get(front.roadNumber)!.kind];
  chunk.houses.push([floors ?? guessedFloors, front?.edge ?? -1, Number(hasShop), ...packLine(outline, corner)]);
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
for (const { number, line, kind, widthMetres } of roads) {
  const random = new SeededRandom(`outer-road:${toDecimetres(line[0].x)}:${toDecimetres(line[0].z)}:${line.length}`);
  if (outerRules.poleRoadKinds.includes(kind) && widthMetres >= poleRules.minRoadWidthMetres) {
    walkAlong(line, random.between(0, poleRules.spacingMetres.min), () => random.between(poleRules.spacingMetres.min, poleRules.spacingMetres.max), (point, direction) => {
      const offset = widthMetres / 2 + poleRules.pastRoadEdgeMetres;
      const spot = { x: point.x - direction.z * offset, z: point.z + direction.x * offset };
      const heightMetres = random.between(poleRules.heightMetres.min, poleRules.heightMetres.max);
      if (!isOuter(spot) || isOnAnotherRoad(spot, number)) return;
      const { chunk, corner } = chunkAt(spot);
      chunk.poles.push(...[spot.x - corner.x, spot.z - corner.z, heightMetres].map(toDecimetres));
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
    if ([spot, ...parkedVehicleCorners(spot, direction, model)].some((place) => !isOuter(place) || isOnAnotherRoad(place, number))) return;
    const { chunk, tile, corner } = chunkAt(spot);
    const headingDegrees = Math.round((Math.atan2(direction.x, -direction.z) * 180) / Math.PI + turnDegrees + 720) % 360;
    chunk.parked.push(toDecimetres(spot.x - corner.x), toDecimetres(spot.z - corner.z), headingDegrees, numberIn(tile.vehicleTypes, type), numberIn(tile.colours, colour));
    parkedCount++;
  });
}

// ---- Water, parks and their trees ----

const hasHouse = ({ x, z }: WorldPoint) => (keptByBucket.get(`${Math.floor(x / BUCKET_METRES)},${Math.floor(z / BUCKET_METRES)}`) ?? []).some((outline) => isInsidePolygon(x, z, outline));
let treeCount = 0;
const halfway = (one: WorldPoint, other: WorldPoint): WorldPoint => ({ x: (one.x + other.x) / 2, z: (one.z + other.z) / 2 });
/** Trees on a loose net over `box`, wherever there is room and `mayStandAt` agrees. */
function plantTrees(random: SeededRandom, box: typeof bounds, { everyMetres, share }: { everyMetres: number; share: number }, mayStandAt: (spot: WorldPoint) => boolean): void {
  for (let x = box.minX; x < box.maxX; x += everyMetres) {
    for (let z = box.minZ; z < box.maxZ; z += everyMetres) {
      const spot = { x: x + random.between(0, everyMetres), z: z + random.between(0, everyMetres) };
      const heightMetres = random.between(rules.trees.heightMetres.min, rules.trees.heightMetres.max);
      const isOnRoad = () => roadSegments.near(spot).some((segment) => distanceToSegment(spot.x, spot.z, segment.start, segment.end) < segment.halfWidth + rules.trees.clearanceMetres / 2);
      if (random.next() >= share || !isOuter(spot) || !mayStandAt(spot) || isOnRoad() || hasHouse(spot)) continue;
      const { chunk, corner } = chunkAt(spot);
      chunk.trees.push(...[spot.x - corner.x, spot.z - corner.z, heightMetres].map(toDecimetres));
      treeCount++;
    }
  }
}
const waterOutlines: WorldPoint[][] = [];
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
  if (kind !== 'park') {
    waterOutlines.push(outline);
    continue;
  }
  const [xs, zs] = [outline.map(({ x }) => x), outline.map(({ z }) => z)];
  const random = new SeededRandom(`outer-park:${toDecimetres(outline[0].x)}:${toDecimetres(outline[0].z)}`);
  plantTrees(random, { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, outerRules.parkTrees, ({ x, z }) => isInsidePolygon(x, z, outline));
}
for (const { class: kind, name, line: lonLatLine } of source.waterLines) {
  // A canal that runs on from the detailed map stays as wide and as dirty as it is there.
  const onDetailedMap = manifest.waterLines.find((waterLine) => name && waterLine.name === name);
  const widthMetres = onDetailedMap?.widthMetres ?? outerRules.waterWidthsMetres[kind];
  if (widthMetres === undefined) continue;
  const isNala = onDetailedMap?.isNala ?? outerRules.nalaKinds.includes(kind);
  const line = cutAtBorders(worldLine(lonLatLine));
  overview.waterLines.push({ width: toDecimetres(widthMetres), ...(isNala ? { isNala: true } : {}), line: packLine(withoutSmallBends(line), mapCentre) });
  // Cut where it goes from one tile into the next.
  let piece: WorldPoint[] = [];
  line.forEach((point, index) => {
    piece.push(point);
    const [here, next] = [tileKeyAt(piece[0].x, piece[0].z), line[index + 1]];
    if (piece.length < 2) return;
    const isOutside = isOuter(halfway(piece[0], piece[1]));
    if (next && tileKeyAt(point.x, point.z) === here && isOuter(halfway(point, next)) === isOutside) return;
    if (isOutside) tileFor(here).waterLines.push({ width: toDecimetres(widthMetres), ...(isNala ? { isNala: true } : {}), line: packLine(piece, cornerOfTile(here)) });
    piece = [point];
  });
}

// The data says nothing about open land; without a few trees it would be bare to the horizon. They are made up.
const waterBoxes = waterOutlines.map((outline) => ({ outline, minX: Math.min(...outline.map(({ x }) => x)), maxX: Math.max(...outline.map(({ x }) => x)), minZ: Math.min(...outline.map(({ z }) => z)), maxZ: Math.max(...outline.map(({ z }) => z)) }));
const isInWater = (spot: WorldPoint) => waterBoxes.some((water) => isIn(water, spot) && isInsidePolygon(spot.x, spot.z, water.outline));
plantTrees(new SeededRandom('outer-land'), bounds, outerRules.openLandTrees, (spot) => !isInWater(spot));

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
await writeFile(`${DATA_FILES.outerOutputFolder}/overview.json`, JSON.stringify(outerOverviewSchema.parse(overview)));
await writeFile(`${DATA_FILES.outerOutputFolder}/index.json`, JSON.stringify(outerIndexSchema.parse({ overtureRelease: source.release, bounds, tileKeys })));
console.log(`Houses: ${keptHouses.length} (${trimmedOffRoads} cut back to the edge of a road, ${leftOutOnRoads} left out for standing on one, ${houses.length - keptHouses.length} drawn twice)`);
console.log(`Roads: ${roads.length}; poles: ${poleCount}; parked vehicles: ${parkedCount}; trees: ${treeCount}`);
console.log(`Wrote ${tiles.size} tiles, ${(bytes / 1e6).toFixed(1)} MB, to ${DATA_FILES.outerOutputFolder}/`);
