// Turns the downloaded buildings, roads, water and parks of the city round the detailed map into the game's files
// (public/outer/). The work is done district by district (build-outer-district.ts); here is only what needs all of the city.
//
//   npm run map:build-outer            all of it
//   npm run map:build-outer -- 0_0     only these districts again, the others stay as they are
//
// Map data © OpenStreetMap contributors (ODbL), © Overture Maps Foundation (ODbL).

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { generationRules, mapArea } from '../src/config/worldConfig';
import { manifestSchema, type Flyover } from '../src/schema/mapOutputSchemas';
import { outerDistrictSchema, outerIndexSchema, outerOverviewSchema, outerTrainsSchema, type OuterOverview } from '../src/schema/outerSchemas';
import { boxAround, nearestPointOnSegment, pointsFromFlat } from '../src/world/geometry';
import { packCover } from '../src/world/groundCover';
import { HeightNet, netOver } from '../src/world/heightNet';
import { boxOfDistrict, districtKeysIn, districtSizeMetres, packLine, toDecimetres } from '../src/world/outerPlaces';
import { toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { RaisedGround } from '../src/world/raisedGround';
import { DATA_FILES, readJson, readReality } from './dataFiles';
import type { OuterPlacesSource } from './download-outer-places';
import type { OuterRoadsSource, OuterWay } from './download-outer-roads';
import { cityBounds, districtOutputFile, doTouch, extractFile, inCity, isIn, partFile, widened, type DistrictExtract, type DistrictPart } from './outerDistricts';
import { metroStationsOn } from './outerLandmarks';
import { roadsAmong, wayLine, widthsOfRoads } from './outerRoadWidths';
import { RoadSegments } from './roadSegments';
import { metroPaths, railPaths } from './trainPaths';

/** Each needs up to about 1 GB of memory. */
const AT_THE_SAME_TIME = 2;
const onlyThese = process.argv.slice(2);
// The last metre of the city is not in the next district.
const districtKeys = districtKeysIn(widened(cityBounds, -1));
const manifest = manifestSchema.parse(await readJson(`${DATA_FILES.mapOutputFolder}/manifest.json`));

// ---- Before: the roads of the city, cut where districts meet ----

let lastNewNode = 0;
/** OpenStreetMap's own numbers are above 0. */
function newNode(): number {
  return --lastNewNode;
}

const osmRoads = (await readJson(DATA_FILES.outerRoads)) as OuterRoadsSource;
for (const { name, osmWayId, afterOsmNodeId, points } of (await readReality()).roadBends) {
  const way = osmRoads.ways.find(({ id }) => id === osmWayId);
  const afterIndex = way?.nodes.indexOf(afterOsmNodeId) ?? -1;
  if (!way || afterIndex < 0) throw new Error(`roads.json → bends "${name}": OSM way ${osmWayId} with the point ${afterOsmNodeId} is not among the roads of the city`);
  way.geometry.splice(afterIndex + 1, 0, ...points);
  // Points of our own; the count of both lists has to stay the same.
  way.nodes.splice(afterIndex + 1, 0, ...points.map(newNode));
}

const { minX: bordersFromX, minZ: bordersFromZ } = boxOfDistrict(districtKeys[0]);
/** How far along from one place to the next the borders between them are, as shares. */
function borderShares(from: number, to: number, bordersFrom: number): number[] {
  const [first, last] = [Math.min(from, to), Math.max(from, to)].map((place) => (place - bordersFrom) / districtSizeMetres);
  return Array.from({ length: Math.max(0, Math.floor(last) - Math.ceil(first) + 1) }, (_, index) => ((Math.ceil(first) + index) * districtSizeMetres + bordersFrom - from) / (to - from)).filter((share) => share > 0 && share < 1);
}
/** A point where it crosses from one district into the next: there one's files end and the other's begin. */
function withPointsOnBorders(way: OuterWay): OuterWay {
  const line = wayLine(way);
  const [nodes, geometry]: [number[], OuterWay['geometry']] = [[], []];
  line.forEach((start, index) => {
    nodes.push(way.nodes[index]);
    geometry.push(way.geometry[index]);
    const end = line[index + 1];
    if (!end) return;
    const shares = [...borderShares(start.x, end.x, bordersFromX), ...borderShares(start.z, end.z, bordersFromZ)].sort((one, other) => one - other);
    for (const share of shares) {
      nodes.push(newNode());
      geometry.push(toLatLon(start.x + (end.x - start.x) * share, start.z + (end.z - start.z) * share));
    }
  });
  return nodes.length === way.nodes.length ? way : { ...way, nodes, geometry };
}

const ways = osmRoads.ways.filter(({ geometry }) => geometry.length > 1).map(withPointsOnBorders);
const widths = widthsOfRoads(roadsAmong(ways));
const boxes = new Map(ways.map((way) => [way.id, boxAround(wayLine(way))]));
await mkdir(DATA_FILES.outerWorkingFolder, { recursive: true });
await mkdir(DATA_FILES.outerOutputFolder, { recursive: true });
const toBuild = onlyThese.length > 0 ? onlyThese : districtKeys;
for (const key of toBuild) {
  const near = widened(inCity(boxOfDistrict(key)), mapArea.outerArea.districtMarginMetres);
  const waysNear = ways.filter(({ id }) => doTouch(boxes.get(id)!, near));
  const extract: DistrictExtract = { ways: waysNear, widths: waysNear.flatMap(({ id }) => (widths.has(id) ? [[id, widths.get(id)!] as [number, number]] : [])) };
  await writeFile(extractFile(key), JSON.stringify(extract));
}
console.log(`${ways.length} roads and railways handed out to ${toBuild.length} districts`);

// ---- The districts ----

const waiting = [...toBuild];
let doneCount = 0;
async function buildDistricts(): Promise<void> {
  for (let key = waiting.shift(); key; key = waiting.shift()) {
    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const builder = spawn(process.execPath, ['--max-old-space-size=3000', '--import', 'tsx', 'tools/build-outer-district.ts', key!], { stdio: 'inherit' });
      builder.on('error', reject);
      builder.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`District ${key} failed`))));
    });
    console.log(`District ${key} done in ${Math.round((Date.now() - startedAt) / 1000)} s (${++doneCount} of ${toBuild.length})`);
  }
}
await Promise.all(Array.from({ length: AT_THE_SAME_TIME }, buildDistricts));

// ---- After: what covers the whole city ----

const parts = new Map<string, DistrictPart>();
for (const key of districtKeys) if (existsSync(partFile(key))) parts.set(key, (await readJson(partFile(key))) as DistrictPart);

const chunkMetres = mapArea.chunkSizeMetres;
const chunksAcross = { firstColumn: cityBounds.minX / chunkMetres, firstRow: cityBounds.minZ / chunkMetres, columns: (cityBounds.maxX - cityBounds.minX) / chunkMetres, rows: (cityBounds.maxZ - cityBounds.minZ) / chunkMetres };
const farCover = new Uint8Array(chunksAcross.columns * chunksAcross.rows);
const overview: OuterOverview = { roads: [], areas: [], waterLines: [] };
const counts = new Map<string, number>();
for (const part of parts.values()) {
  for (const [column, row, kind] of part.farCover) farCover[(row - chunksAcross.firstRow) * chunksAcross.columns + column - chunksAcross.firstColumn] = kind;
  for (const road of part.overview.roads) overview.roads.push(road);
  for (const area of part.overview.areas) overview.areas.push(area);
  for (const waterLine of part.overview.waterLines) overview.waterLines.push(waterLine);
  for (const [what, count] of Object.entries(part.counts)) counts.set(what, (counts.get(what) ?? 0) + count);
}
const tileKeys = [...parts.values()].flatMap((part) => part.tileKeys).sort();

const landNet = new HeightNet(netOver(cityBounds, generationRules.terrain.netEveryMetres));
const viaducts: Flyover[] = [...manifest.viaducts];
for (const key of parts.keys()) {
  const district = outerDistrictSchema.parse(await readJson(districtOutputFile(key)));
  landNet.join(district.land.terrain);
  viaducts.push(...district.viaducts);
}
const raisedGround = new RaisedGround(landNet, manifest.raisedRoads, []);
const deckSegments = new RoadSegments();
const viaductLines = viaducts.map(({ centreLine }) => pointsFromFlat(centreLine));
viaductLines.forEach((line, number) => deckSegments.addRoad(number, line, 0));
/** How high the deck of the metro lies there above the street where the player starts. */
function deckLevelAt(spot: WorldPoint): number {
  let [nearestMetres, levelMetres] = [Infinity, raisedGround.dryGroundAt(spot.x, spot.z)];
  const groundMetres = levelMetres;
  for (const { wayId, start, end } of deckSegments.near(spot)) {
    const nearest = nearestPointOnSegment(spot.x, spot.z, start, end);
    const metres = Math.hypot(nearest.x - spot.x, nearest.z - spot.z);
    if (metres >= nearestMetres) continue;
    const { heightsMetres } = viaducts[wayId];
    const index = viaductLines[wayId].indexOf(start);
    const share = Math.hypot(nearest.x - start.x, nearest.z - start.z) / (Math.hypot(end.x - start.x, end.z - start.z) || 1);
    [nearestMetres, levelMetres] = [metres, groundMetres + heightsMetres[index] + (heightsMetres[index + 1] - heightsMetres[index]) * share];
  }
  return levelMetres;
}
const { places } = (await readJson(DATA_FILES.outerPlaces)) as OuterPlacesSource;
const metroLines = viaducts.map(({ isSingleTrack }, number) => ({ line: viaductLines[number], isSingleTrack }));
const stations = metroStationsOn(places, metroLines, () => '', () => true);
const trainPaths = [...railPaths(ways, (spot) => isIn(cityBounds, spot), ({ x, z }) => raisedGround.dryGroundAt(x, z)), ...metroPaths(ways, metroLines, deckLevelAt, stations)];
const paths = trainPaths.map(({ kind, line, heightsMetres, stops }) => ({ kind, line: packLine(line, { x: 0, z: 0 }), heights: heightsMetres.map(toDecimetres), stops: stops.map(({ metres }) => Math.round(metres)), stopNames: stops.map(({ name }) => name) }));

await writeFile(`${DATA_FILES.outerOutputFolder}/trains.json`, JSON.stringify(outerTrainsSchema.parse({ paths })));
await writeFile(`${DATA_FILES.outerOutputFolder}/overview.json`, JSON.stringify(outerOverviewSchema.parse(overview)));
const release = await readJson(`${DATA_FILES.outerAreaFolder}/release.json`);
await writeFile(
  `${DATA_FILES.outerOutputFolder}/index.json`,
  JSON.stringify(outerIndexSchema.parse({ overtureRelease: release, osmDate: osmRoads.osmDate, bounds: cityBounds, tileKeys, districtKeys: [...parts.keys()], farCover: { ...chunksAcross, cover: packCover(farCover) } })),
);

const wanted = new Set(['trains.json', 'overview.json', 'index.json', ...tileKeys.map((key) => `${key}.json`), ...[...parts.keys()].map((key) => `district_${key}.json`)]);
let bytes = 0;
for (const fileName of await readdir(DATA_FILES.outerOutputFolder)) {
  if (!wanted.has(fileName)) await rm(`${DATA_FILES.outerOutputFolder}/${fileName}`);
  else bytes += (await stat(`${DATA_FILES.outerOutputFolder}/${fileName}`)).size;
}
for (const [what, count] of counts) console.log(`  ${what}: ${Math.round(count).toLocaleString('en')}`);
console.log(`  trains: ${trainPaths.length} ways, ${stations.length} metro stations above the ground, ${trainPaths.reduce((sum, { stops }) => sum + stops.length, 0)} stops`);
console.log(`Wrote ${tileKeys.length} tiles and ${parts.size} districts, ${(bytes / 1e6).toFixed(1)} MB, to ${DATA_FILES.outerOutputFolder}/`);
