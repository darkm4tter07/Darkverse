// Downloads what the city round the detailed map is made of (buildings, roads, water, parks) from Overture Maps.
//
//   npm run map:download-outer
//
// The box is data/config/map-area.json → outerArea. The files it writes, one for each district, are big and not kept
// in git; the small game files made from them (npm run map:build-outer) are.
//
// Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { once } from 'node:events';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { mapArea } from '../src/config/worldConfig';
import { boxAround } from '../src/world/geometry';
import { districtKeysIn } from '../src/world/outerPlaces';
import { toWorld } from '../src/world/projection';
import { DATA_FILES } from './dataFiles';
import { OvertureReader, type OvertureRow } from './overture';

/** A list of [lon, lat] pairs. */
export type LonLatLine = [number, number][];

export interface OuterBuilding {
  outline: LonLatLine;
  heightMetres: number | null;
  floors: number | null;
}
export interface OuterSmallRoad {
  line: LonLatLine;
  class: string;
  name: string | null;
  isBridge: boolean;
  isTunnel: boolean;
}

/** What lies in a district or not far from it. */
export interface OuterAreaSource {
  release: string;
  buildings: OuterBuilding[];
  roads: OuterSmallRoad[];
  areas: Array<{ kind: 'water' | 'park'; outline: LonLatLine }>;
  waterLines: Array<{ class: string; line: LonLatLine; name: string | null }>;
}
type Kind = Exclude<keyof OuterAreaSource, 'release'>;

const { box, mostDownloadMegabytes, districtMarginMetres } = mapArea.outerArea;
const overture = await OvertureReader.ofNewestRelease(mostDownloadMegabytes * 1e6);
await rm(DATA_FILES.outerAreaFolder, { recursive: true, force: true });
await mkdir(DATA_FILES.outerAreaFolder, { recursive: true });
await writeFile(`${DATA_FILES.outerAreaFolder}/release.json`, JSON.stringify(overture.release));

const COORDINATE_DIGITS = 1e7;
const shorter = (line: LonLatLine): LonLatLine => line.map(([lon, lat]) => [Math.round(lon * COORDINATE_DIGITS) / COORDINATE_DIGITS, Math.round(lat * COORDINATE_DIGITS) / COORDINATE_DIGITS]);

// All of it would never fit into memory: every district gets a file of its own, one thing on each line.
const files = new Map<string, WriteStream>();
const counts = new Map<Kind, number>();
async function save<What extends Kind>(what: What, thing: OuterAreaSource[What][number], line: LonLatLine): Promise<void> {
  counts.set(what, (counts.get(what) ?? 0) + 1);
  const corners = line.map(([lon, lat]) => toWorld(lat, lon));
  const { minX, maxX, minZ, maxZ } = boxAround(corners);
  const text = `${JSON.stringify([what, thing])}\n`;
  for (const key of districtKeysIn({ minX: minX - districtMarginMetres, maxX: maxX + districtMarginMetres, minZ: minZ - districtMarginMetres, maxZ: maxZ + districtMarginMetres })) {
    if (!files.has(key)) files.set(key, createWriteStream(`${DATA_FILES.outerAreaFolder}/${key}.ndjson`));
    if (!files.get(key)!.write(text)) await once(files.get(key)!, 'drain');
  }
}

/** The outer rings of a polygon or of each part of a multipolygon; holes are left out. */
function outlinesOf({ geometry }: OvertureRow): LonLatLine[] {
  if (geometry?.type === 'Polygon') return [shorter(geometry.coordinates[0])];
  return geometry?.type === 'MultiPolygon' ? geometry.coordinates.map((part: LonLatLine[]) => shorter(part[0])) : [];
}

await overture.readRows('buildings/building', box, ['geometry', 'height', 'num_floors'], async (row) => {
  const [outline] = outlinesOf(row);
  if (outline) await save('buildings', { outline, heightMetres: row.height ?? null, floors: row.num_floors ?? null }, outline);
});
await overture.readRows('transportation/segment', box, ['geometry', 'subtype', 'class', 'names', 'road_flags'], async (row) => {
  if (row.subtype !== 'road' || row.geometry?.type !== 'LineString') return;
  const flags: string[] = (row.road_flags ?? []).flatMap((rule: { values?: string[] }) => rule.values ?? []);
  const line = shorter(row.geometry.coordinates);
  await save('roads', { line, class: row.class ?? 'unknown', name: row.names?.primary ?? null, isBridge: flags.includes('is_bridge'), isTunnel: flags.includes('is_tunnel') }, line);
});
await overture.readRows('base/water', box, ['geometry', 'class', 'names'], async (row) => {
  if (row.geometry?.type === 'LineString') {
    const line = shorter(row.geometry.coordinates);
    await save('waterLines', { class: row.class ?? 'unknown', line, name: row.names?.primary ?? null }, line);
  }
  for (const outline of outlinesOf(row)) await save('areas', { kind: 'water', outline }, outline);
});
await overture.readRows('base/land_use', box, ['geometry', 'subtype', 'class'], async (row) => {
  if (row.subtype === 'park' || row.class === 'grass') for (const outline of outlinesOf(row)) await save('areas', { kind: 'park', outline }, outline);
});

for (const file of files.values()) {
  file.end();
  await once(file, 'finish');
}
console.log(`Saved ${[...counts].map(([what, count]) => `${count} ${what}`).join(', ')} to ${files.size} files in ${DATA_FILES.outerAreaFolder}/, ${(overture.bytesDownloaded / 1e6).toFixed(0)} MB downloaded`);
